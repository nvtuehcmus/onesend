/**
 * What happens to a session's data when the session ends. These are the
 * acceptance checks for "deleted for good": the session object ends the
 * session and forgets what it knew at once, and the purge queue's consumer
 * (the jobs Worker) deletes what the session stored.
 */
import { blobKeys } from "../../src/shared/provider/blob-store";
import { routes } from "@onesend/shared/contract";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { decoyKind } from "../../src/shared/token";
import type { SessionRecord } from "../../src/repository/session.store";
import {
  call,
  CHUNK_SIZE,
  createSession,
  dataOf,
  declareFile,
  errorCode,
  join,
  putChunk,
  sessionUid,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";
import { drainPurges, waitingPurges } from "../purges";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

afterEach(() => {
  vi.useRealTimers();
});

function object(code: string) {
  return env.SESSIONS.getByName(code);
}

function storedRecord(code: string): Promise<SessionRecord | undefined> {
  return runInDurableObject(object(code), (_instance, state) =>
    state.storage.kv.get<SessionRecord>("session"),
  );
}

/** Rows of the object's own tables: what it knew of downloads, chunks, files, devices and the Text. */
function objectRows(code: string): Promise<number[]> {
  return runInDurableObject(object(code), (_instance, state) =>
    ["downloads", "chunks", "files", "devices", "note_entries", "note_garbage"].map(
      (table) =>
        state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n,
    ),
  );
}

async function directoryRow(uid: string) {
  return env.DB.prepare("SELECT uid FROM sessions WHERE uid = ?")
    .bind(uid)
    .first<{ uid: string }>();
}

describe("destroying a session", () => {
  it("forgets at once, deletes what it stored through the queue, and ends after the settle time", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE + 1);
    await uploadAll(session.code, file);
    const uid = await sessionUid(session.code);
    expect(await storedKeys(blobKeys.session(uid))).toHaveLength(4);

    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    // Before anything else runs, the object keeps only the record that ends the purge.
    expect(await objectRows(session.code)).toEqual([0, 0, 0, 0, 0, 0]);
    const ended = await storedRecord(session.code);
    expect(ended?.state).toBe("destroyed");
    expect(ended?.purge).toMatchObject({ reason: "owner", queued: false });

    // The alarm hands the deletion to the purge queue.
    expect(await runDurableObjectAlarm(object(session.code))).toBe(true);
    expect((await waitingPurges()).map((row) => row.key)).toEqual([`session:${uid}`]);
    expect((await storedRecord(session.code))?.purge?.queued).toBe(true);

    // The consumer deletes every blob, but the purge is not final yet: an
    // upload grant issued before the end could still be valid.
    expect(await drainPurges()).toEqual([`session:${uid}`]);
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect(await directoryRow(uid)).not.toBeNull();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    expect(await drainPurges()).toEqual([]);

    // Nothing of the session is left: not its row in the directory, not its object.
    expect(await directoryRow(uid)).toBeNull();
    expect(await storedRecord(session.code)).toBeUndefined();
    expect(await runDurableObjectAlarm(object(session.code))).toBe(false);
  });

  it("refuses everyone at once, and removes the key slot in the first round", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    const uid = await sessionUid(session.code);

    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    // Before any deletion has run, nobody can enter and no chunk can be read.
    const entry = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(entry.status).toBe(401);
    const info = await call("GET", routes.access(session.code));
    // The code now answers like a code that never existed.
    expect(await dataOf(info)).toMatchObject({
      kind: await decoyKind(env.SIGNING_KEY, session.code),
    });

    await runDurableObjectAlarm(object(session.code));
    await drainPurges();
    expect(await env.BLOBS.head(blobKeys.slot(uid))).toBeNull();
    expect(await env.BLOBS.head(blobKeys.meta(uid, file.fileId))).toBeNull();
  });

  it("refuses and removes a chunk that lands after the end", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE * 2);
    await putChunk(session.code, file, 0, file.chunks[0]!);
    const uid = await sessionUid(session.code);

    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await runDurableObjectAlarm(object(session.code));
    await drainPurges();

    // The grant is still valid for several minutes, so the body is accepted
    // and stored; the session object then refuses it and the blob is removed.
    const late = await putChunk(session.code, file, 1, file.chunks[1]!);
    expect(late.status).toBe(409);
    expect(await errorCode(late)).toBe("CHUNK_REJECTED");
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
  });

  it("removes anything that still arrived, in the final check", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);
    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await runDurableObjectAlarm(object(session.code));
    await drainPurges();

    // Simulate a blob written by a Worker that died before it could clean up.
    const straggler = blobKeys.chunk(uid, "ab".repeat(16), 0);
    await env.BLOBS.put(straggler, new Uint8Array(64));

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    expect(await drainPurges()).toEqual([]);

    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect(await directoryRow(uid)).toBeNull();
  });

  it("frees the code only once the purge is recorded", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);
    await call("DELETE", routes.session(session.code), { ticket: session.owner });

    const live = () =>
      env.DB.prepare("SELECT uid FROM sessions WHERE code = ? AND purged_at IS NULL")
        .bind(session.code)
        .first<{ uid: string }>();
    expect((await live())?.uid).toBe(uid);

    await runDurableObjectAlarm(object(session.code));
    await drainPurges();
    expect((await live())?.uid).toBe(uid);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await drainPurges();
    expect(await live()).toBeNull();
  });

  it("hands the deletion over again when the queue could not take it", async () => {
    const session = await createSession();
    await call("DELETE", routes.session(session.code), { ticket: session.owner });

    await env.DB.prepare("ALTER TABLE purge_jobs RENAME TO purge_jobs_unavailable").run();
    try {
      expect(await runDurableObjectAlarm(object(session.code))).toBe(true);
    } finally {
      await env.DB.prepare("ALTER TABLE purge_jobs_unavailable RENAME TO purge_jobs").run();
    }
    expect((await storedRecord(session.code))?.purge).toMatchObject({ queued: false, failures: 1 });

    // The alarm tries again on its own schedule.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + MINUTE);
    expect(await runDurableObjectAlarm(object(session.code))).toBe(true);
    expect((await storedRecord(session.code))?.purge).toMatchObject({ queued: true, failures: 0 });
    expect(await waitingPurges()).toHaveLength(1);
  });

  it("drops its record a day after the settle time if the queue never ends the purge", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);
    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await runDurableObjectAlarm(object(session.code));
    const settleAt = (await storedRecord(session.code))?.purge?.settleAt ?? 0;

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(settleAt + DAY - MINUTE);
    expect(await runDurableObjectAlarm(object(session.code))).toBe(true);
    expect(await storedRecord(session.code)).toBeDefined();

    vi.setSystemTime(settleAt + DAY + MINUTE);
    expect(await runDurableObjectAlarm(object(session.code))).toBe(true);
    expect(await storedRecord(session.code)).toBeUndefined();

    // The deletion still waiting finds an id no object knows, and removes what is left of it.
    expect(await drainPurges()).toEqual([]);
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect(await directoryRow(uid)).toBeNull();
  });
});

describe("expiry", () => {
  it("ends access at the expiry time, before any deletion has run", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    await call("POST", routes.download(session.code, file.fileId), { ticket: member });
    const uid = await sessionUid(session.code);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(session.created.expiresAt - 1000);
    expect((await view(session.code, member)).state).toBe("active");

    vi.setSystemTime(session.created.expiresAt);
    const chunk = await call("GET", routes.chunk(session.code, file.fileId, 0), { ticket: member });
    expect(chunk.status).toBe(401);
    const state = await call("GET", routes.session(session.code), { ticket: session.owner });
    expect(state.status).toBe(401);

    await runDurableObjectAlarm(object(session.code));
    await drainPurges();
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect((await storedRecord(session.code))?.purge?.reason).toBe("expired");
  });

  it("is handled by the alarm even when nobody calls the session again", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(session.created.expiresAt + 1);
    // First alarm: the session ends. Second alarm: its deletion goes to the queue.
    await runDurableObjectAlarm(object(session.code));
    expect(await objectRows(session.code)).toEqual([0, 0, 0, 0, 0, 0]);
    await runDurableObjectAlarm(object(session.code));
    await drainPurges();
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect((await storedRecord(session.code))?.state).toBe("destroyed");
  });
});
