import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { PresenceStore } from "../presence.store";

type Access = "read" | "write";

/**
 * The object's storage as the store sees it, noting each time the store
 * reaches it: a SELECT or a key looked up is a read; any other statement, or
 * a key set or removed, is a write. The schema the store creates is not noted.
 */
function noted(storage: DurableObjectStorage): { storage: DurableObjectStorage; log: Access[] } {
  const log: Access[] = [];
  const sql = {
    exec: (query: string, ...bindings: SqlStorageValue[]) => {
      const statement = query.trim().toUpperCase();
      if (statement.startsWith("SELECT")) log.push("read");
      else if (!statement.startsWith("CREATE")) log.push("write");
      return storage.sql.exec(query, ...bindings);
    },
  };
  const kv = {
    get: (key: string) => {
      log.push("read");
      return storage.kv.get(key);
    },
    put: (key: string, value: unknown) => {
      log.push("write");
      storage.kv.put(key, value);
    },
    delete: (key: string) => {
      log.push("write");
      return storage.kv.delete(key);
    },
  };
  return { storage: { sql, kv } as unknown as DurableObjectStorage, log };
}

/** Runs `test` on the storage of an object of its own, apart from the counter the API uses. */
function withStorage(name: string, test: (storage: DurableObjectStorage) => void): Promise<void> {
  return runInDurableObject(env.PRESENCE.getByName(`store-test-${name}`), (_, state) =>
    test(state.storage),
  );
}

const DAY = "2026-12-04";
const NEXT_DAY = "2026-12-05";

describe("the visit counter's store", () => {
  it("reads its numbers once per wake; a visit after that only writes", async () => {
    await withStorage("reads", (raw) => {
      const { storage, log } = noted(raw);
      const store = new PresenceStore(storage);

      // The first look reads the day, the total and the three things still to do.
      expect(store.visitors(DAY)).toBe(0);
      expect(store.totalVisitors()).toBe(0);
      expect(store.dirtySince()).toBeNull();
      expect(log).toEqual(["read", "read", "read", "read", "read"]);
      log.length = 0;

      // A visit: its count, the first unsaved change, a new peak.
      store.count(DAY, true, true);
      store.markDirty(1000);
      expect(store.notePeak(DAY, 1, 1000)).toBe(true);
      store.markDirty(1000);
      // What every page is then told, and a moment that is no new peak.
      expect(store.visitors(DAY)).toBe(1);
      expect(store.totalVisitors()).toBe(1);
      expect(store.notePeak(DAY, 1, 2000)).toBe(false);
      expect(store.broadcastAt()).toBeNull();
      expect(store.flushedAt()).toBe(0);

      expect(log).toEqual(["write", "write", "write"]);
    });
  });

  it("reads back after a wake what it wrote before", async () => {
    await withStorage("wake", (storage) => {
      const before = new PresenceStore(storage);
      expect(before.totalVisitors()).toBe(0);
      before.count(DAY, true, true);
      before.count(DAY, true, false);
      before.count(NEXT_DAY, true, true);
      before.notePeak(NEXT_DAY, 3, 5000);
      before.markDirty(5000);
      before.setBroadcastAt(9000);

      // Hibernation cleared the object's memory: a new store, the same storage.
      const after = new PresenceStore(storage);
      expect(after.visitors(DAY)).toBe(1);
      expect(after.visitors(NEXT_DAY)).toBe(1);
      expect(after.totalVisitors()).toBe(2);
      expect(after.notePeak(NEXT_DAY, 3, 6000)).toBe(false);
      expect(after.broadcastAt()).toBe(9000);
      expect(after.dirtySince()).toBe(5000);
      expect(after.daysFrom(NEXT_DAY)).toEqual([
        { day: NEXT_DAY, views: 1, visitors: 1, peak: 3, peakAt: 5000 },
      ]);
    });
  });

  it("starts a new counting day from storage, and the total carries on", async () => {
    await withStorage("midnight", (storage) => {
      const store = new PresenceStore(storage);
      store.count(DAY, true, true);
      expect(store.notePeak(DAY, 2, 1000)).toBe(true);
      expect(store.totalVisitors()).toBe(1);

      expect(store.visitors(NEXT_DAY)).toBe(0);
      // The day before had two pages open at once; this day starts from none.
      expect(store.notePeak(NEXT_DAY, 1, 2000)).toBe(true);
      store.count(NEXT_DAY, true, true);
      expect(store.visitors(NEXT_DAY)).toBe(1);
      expect(store.totalVisitors()).toBe(2);
    });
  });

  it("counts no peak for a moment with no page open", async () => {
    await withStorage("empty", (storage) => {
      const store = new PresenceStore(storage);
      expect(store.notePeak(DAY, 0, 1000)).toBe(false);
      expect(store.daysFrom(DAY)).toEqual([]);
    });
  });

  it("keeps a change that came in during a copy for the next copy", async () => {
    await withStorage("copy", (storage) => {
      const store = new PresenceStore(storage);
      store.markDirty(1000);
      const changes = store.changes();
      // A page opened while the copy was on its way to the database.
      store.markDirty(1500);
      store.markFlushed(2000, changes, true);
      expect(store.dirtySince()).toBe(1000);
      expect(store.flushedAt()).toBe(2000);

      store.markFlushed(62_000, store.changes(), true);
      expect(store.dirtySince()).toBeNull();
      // A new wake starts counting changes again; what is unsaved is in storage.
      const after = new PresenceStore(storage);
      expect(after.changes()).toBe(0);
      expect(after.dirtySince()).toBeNull();
      expect(after.flushedAt()).toBe(62_000);
    });
  });
});
