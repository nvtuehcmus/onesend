/**
 * The scheduled sweeps: what they clean up when a session's own deletion did
 * not finish, and what they must never touch.
 */
import { blobKeys } from "../../src/shared/provider/blob-store";
import { routes } from "@onesend/shared/contract";
import { randomBytes, toHex } from "@onesend/shared/protocol";
import {
  createScheduledController,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CRON } from "../../src/job/cron";
import jobs from "../../src/jobs";
import type { PurgeJob } from "../../src/service/purge.types";
import { PURGE_DEAD_LETTERS, PURGE_QUEUE } from "../../src/service/purge.types";
import type { JobsEnv } from "../../src/env";
import { PurgeService } from "../../src/service/purge.service";
import { RetentionService } from "../../src/service/retention.service";
import {
  call,
  createSession,
  declareFile,
  sessionUid,
  setSetting,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";
import { deliver, drainPurges, waitingPurges } from "../purges";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

afterEach(() => {
  vi.useRealTimers();
});

async function runCron(cron: string): Promise<void> {
  await jobs.scheduled(createScheduledController({ cron }), env);
}

async function lastRun(job: string) {
  return env.DB.prepare(
    "SELECT checked, acted, errors, note FROM retention_runs WHERE job = ? ORDER BY id DESC",
  )
    .bind(job)
    .first<{ checked: number; acted: number; errors: number; note: string }>();
}

async function inDirectory(uid: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT uid FROM sessions WHERE uid = ?").bind(uid).first();
  return row !== null;
}

/** Blobs under a session prefix that no session object knows about. */
async function plantBlobs(uid: string, count = 2): Promise<void> {
  for (let i = 0; i < count; i++) {
    await env.BLOBS.put(blobKeys.chunk(uid, "cd".repeat(16), i), new Uint8Array(40));
  }
}

describe("the five-minute sweep", () => {
  it("ends an expired session whose alarm has stopped, and deletes what it stored", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    const uid = await sessionUid(session.code);
    const stub = env.SESSIONS.getByName(session.code);

    // The session's own clock is gone: as if its alarm had failed for good.
    await runInDurableObject(stub, (_instance, state) => state.storage.deleteAlarm());
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(session.created.expiresAt + 5 * MINUTE);
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(await storedKeys(blobKeys.session(uid))).toHaveLength(3);

    await runCron(CRON.expired);
    expect((await lastRun("expired"))?.checked).toBeGreaterThanOrEqual(1);
    // The sweep only queued it; the queue's consumer asks the object, which
    // ends the session, and then deletes what the session stored.
    expect((await waitingPurges()).map((row) => row.key)).toContain(`session:${uid}`);
    expect(await drainPurges()).toEqual([`session:${uid}`]);
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect(await inDirectory(uid)).toBe(true);

    // Once the last upload grant has expired, one more listing ends it.
    vi.setSystemTime(session.created.expiresAt + 21 * MINUTE);
    expect(await drainPurges()).toEqual([]);
    expect(await inDirectory(uid)).toBe(false);
    expect(await runDurableObjectAlarm(stub)).toBe(false);
  });

  it("corrects the directory instead of deleting when the session is still running", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    const uid = await sessionUid(session.code);
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE uid = ?")
      .bind(Date.now() - 10 * MINUTE, uid)
      .run();

    await runCron(CRON.expired);
    await drainPurges();

    const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE uid = ?")
      .bind(uid)
      .first<{ expires_at: number }>();
    expect(row?.expires_at).toBe(session.created.expiresAt);
    expect(await storedKeys(blobKeys.session(uid))).toHaveLength(3);
    expect((await view(session.code, session.owner)).state).toBe("active");
  });

  it("cleans up after a session no object knows, and forgets it once nothing is left", async () => {
    const uid = toHex(randomBytes(16));
    await env.DB.prepare(
      `INSERT INTO sessions (uid, code, plan_id, created_at, expires_at, creator_ip_hash)
       VALUES (?, '31415926', 'free', ?, ?, 'test')`,
    )
      .bind(uid, Date.now() - DAY, Date.now() - 10 * MINUTE)
      .run();
    await plantBlobs(uid);

    await runCron(CRON.expired);
    expect(await storedKeys(blobKeys.session(uid))).toHaveLength(2);
    await drainPurges();

    // Its row goes once a listing comes back empty.
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
    expect(await inDirectory(uid)).toBe(false);
    expect(await waitingPurges()).toEqual([]);
  });

  it("sends a deletion once while it waits, and again after it is done", async () => {
    const uid = toHex(randomBytes(16));
    await env.DB.prepare(
      `INSERT INTO sessions (uid, code, plan_id, created_at, expires_at, creator_ip_hash)
       VALUES (?, '27182818', 'free', ?, ?, 'test')`,
    )
      .bind(uid, Date.now() - DAY, Date.now() - 10 * MINUTE)
      .run();

    await runCron(CRON.expired);
    expect((await lastRun("expired"))?.acted).toBe(1);
    // Still waiting: the next run does not send it again.
    await runCron(CRON.expired);
    expect((await lastRun("expired"))?.acted).toBe(0);
    expect(await waitingPurges()).toHaveLength(1);
  });

  it("leaves sessions alone until they are past the grace period", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);
    const stub = env.SESSIONS.getByName(session.code);
    // The alarm is gone, so only the sweep could end this session.
    await runInDurableObject(stub, (_instance, state) => state.storage.deleteAlarm());

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(session.created.expiresAt + 30 * 1000);
    await runCron(CRON.expired);
    expect((await waitingPurges()).map((row) => row.key)).not.toContain(`session:${uid}`);

    const record = await runInDurableObject(stub, (_instance, state) =>
      state.storage.kv.get<{ state: string }>("session"),
    );
    expect(record).toMatchObject({ state: "active" });
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(await inDirectory(uid)).toBe(true);
  });
});

describe("the hourly sweep", () => {
  beforeEach(async () => {
    await setSetting("orphan_grace_seconds", 0);
    await setSetting("orphan_breaker", 15);
    // Start every test from an empty bucket except for what it plants itself.
    for (const key of await storedKeys(blobKeys.root())) await env.BLOBS.delete(key);
    await env.DB.prepare("DELETE FROM sweep_state").run();
  });

  it("deletes blobs that belong to no live session and keeps those that do", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    const liveUid = await sessionUid(session.code);
    const orphan = toHex(randomBytes(16));
    await plantBlobs(orphan, 3);

    await runCron(CRON.orphans);
    expect(await lastRun("orphans")).toMatchObject({ checked: 2, acted: 1, errors: 0 });
    expect((await waitingPurges()).map((row) => row.key)).toContain(`orphan:${orphan}`);
    await drainPurges();

    expect(await storedKeys(blobKeys.session(orphan))).toEqual([]);
    expect(await storedKeys(blobKeys.session(liveUid))).toHaveLength(3);
  });

  it("treats the blobs of a purged session as orphans", async () => {
    const session = await createSession();
    const uid = await sessionUid(session.code);
    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await env.DB.prepare("UPDATE sessions SET purged_at = ? WHERE uid = ?")
      .bind(Date.now(), uid)
      .run();
    await plantBlobs(uid, 1);

    await runCron(CRON.orphans);
    await drainPurges();
    expect(
      (await storedKeys(blobKeys.session(uid))).filter((key) => !key.endsWith("_slot")),
    ).toEqual([]);
  });

  it("never deletes a blob younger than the grace period", async () => {
    await setSetting("orphan_grace_seconds", 3600);
    const orphan = toHex(randomBytes(16));
    await plantBlobs(orphan);

    await runCron(CRON.orphans);
    await drainPurges();
    // The consumer left them, and the job is done: a later sweep finds them again.
    expect(await storedKeys(blobKeys.session(orphan))).toHaveLength(2);
    expect(await waitingPurges()).toEqual([]);
  });

  it("deletes nothing and reports when it finds more orphans than expected", async () => {
    await setSetting("orphan_breaker", 2);
    const orphans = [0, 1, 2].map(() => toHex(randomBytes(16)));
    for (const uid of orphans) await plantBlobs(uid, 1);

    await runCron(CRON.orphans);

    for (const uid of orphans) expect(await storedKeys(blobKeys.session(uid))).toHaveLength(1);
    const run = await lastRun("orphans");
    expect(run).toMatchObject({ acted: 0, errors: 1 });
    expect(run?.note).toContain("breaker");
    expect(await waitingPurges()).toEqual([]);
  });

  it("deletes nothing when the directory cannot be read", async () => {
    const orphan = toHex(randomBytes(16));
    await plantBlobs(orphan);
    await env.DB.prepare("ALTER TABLE sessions RENAME TO sessions_unavailable").run();
    try {
      await expect(new RetentionService(env).sweepOrphans()).rejects.toThrow();
    } finally {
      await env.DB.prepare("ALTER TABLE sessions_unavailable RENAME TO sessions").run();
    }
    expect(await storedKeys(blobKeys.session(orphan))).toHaveLength(2);
  });
});

describe("the purge queue", () => {
  /** A live session whose directory row is wrong, so its job writes to the directory. */
  async function liveSessionJob(): Promise<PurgeJob> {
    const session = await createSession();
    return { kind: "session", uid: await sessionUid(session.code), code: session.code };
  }

  it("acknowledges a deletion it did and forgets it", async () => {
    const job = await liveSessionJob();
    await env.DB.prepare("INSERT INTO purge_jobs (key, job, queued_at) VALUES (?, ?, ?)")
      .bind(`session:${job.uid}`, JSON.stringify(job), Date.now())
      .run();

    const result = await deliver(PURGE_QUEUE, [job]);
    expect(result.explicitAcks).toEqual(["m0"]);
    expect(result.retryMessages).toEqual([]);
    expect(await waitingPurges()).toEqual([]);
  });

  it("retries a deletion that fails, first on the queue and then from the dead letters", async () => {
    const job = await liveSessionJob();
    await env.DB.prepare("INSERT INTO purge_jobs (key, job, queued_at) VALUES (?, ?, ?)")
      .bind(`session:${job.uid}`, JSON.stringify(job), Date.now())
      .run();
    // The directory cannot be written: the job fails where it corrects it.
    await env.DB.prepare("ALTER TABLE sessions RENAME TO sessions_unavailable").run();
    try {
      for (const queue of [PURGE_QUEUE, PURGE_DEAD_LETTERS]) {
        const result = await deliver(queue, [job]);
        // Retried with the consumer's own delay: a minute, or three hours.
        expect(result.retryMessages.map((retry) => retry.msgId)).toEqual(["m0"]);
        expect(result.explicitAcks).toEqual([]);
      }
    } finally {
      await env.DB.prepare("ALTER TABLE sessions_unavailable RENAME TO sessions").run();
    }
    // Still waiting, so no sweep sends it twice meanwhile.
    expect(await waitingPurges()).toHaveLength(1);
  });

  it("drops a message it cannot read", async () => {
    const result = await deliver(PURGE_QUEUE, [{ kind: "something-else" }]);
    expect(result.explicitAcks).toEqual(["m0"]);
    expect(result.retryMessages).toEqual([]);
  });

  it("drops a deletion that reaches outside the session it names", async () => {
    const uid = toHex(randomBytes(16));
    const other = toHex(randomBytes(16));
    await plantBlobs(other, 1);
    const result = await deliver(PURGE_QUEUE, [
      { kind: "files", uid, prefixes: [blobKeys.file(other, "cd".repeat(16))] },
      { kind: "files", uid, prefixes: [blobKeys.session(uid)] },
      { kind: "blobs", uid, keys: [blobKeys.chunk(other, "cd".repeat(16), 0)] },
    ]);
    expect(result.explicitAcks).toEqual(["m0", "m1", "m2"]);
    expect(await storedKeys(blobKeys.session(other))).toHaveLength(1);
  });

  it("gives a deletion back to the ledger when the queue refuses it, so the next attempt sends it", async () => {
    const refusing = () => Promise.reject(new Error("queue unavailable"));
    const down: JobsEnv = {
      DB: env.DB,
      BLOBS: env.BLOBS,
      SESSIONS: env.SESSIONS,
      PURGE: { send: refusing, sendBatch: refusing } as unknown as Queue,
    };
    const job: PurgeJob = { kind: "orphan", uid: toHex(randomBytes(16)) };
    await expect(new PurgeService(down).enqueue([job], Date.now())).rejects.toThrow(
      "queue unavailable",
    );
    expect(await waitingPurges()).toEqual([]);
    expect(await new PurgeService(env).enqueue([job], Date.now())).toBe(1);
    expect(await waitingPurges()).toHaveLength(1);
  });
});

describe("the daily sweep", () => {
  it("reports deletions that have waited more than a day", async () => {
    await env.DB.prepare("INSERT INTO purge_jobs (key, job, queued_at) VALUES (?, ?, ?)")
      .bind("orphan:stuck", JSON.stringify({ kind: "orphan", uid: "stuck" }), Date.now() - 2 * DAY)
      .run();
    await runCron(CRON.retention);
    const run = await lastRun("retention");
    expect(run?.errors).toBe(1);
    expect(run?.note).toContain("deletions waiting over a day 1");
    await env.DB.prepare("DELETE FROM purge_jobs").run();
  });

  it("removes rows an older version kept, session starts after a day, and old run records", async () => {
    const now = Date.now();
    const insert = (uid: string, purgedDaysAgo: number | null) => {
      let purgedAt: number | null = null;
      if (purgedDaysAgo !== null) purgedAt = now - purgedDaysAgo * DAY;
      return env.DB.prepare(
        `INSERT INTO sessions (uid, code, plan_id, created_at, expires_at, purged_at, creator_ip_hash)
         VALUES (?, ?, 'free', ?, ?, ?, 'test')`,
      )
        .bind(
          uid,
          String(20_000_000 + Math.floor(Math.random() * 1_000_000)),
          now - 40 * DAY,
          now - 39 * DAY,
          purgedAt,
        )
        .run();
    };
    const old = toHex(randomBytes(16));
    const recent = toHex(randomBytes(16));
    const unpurged = toHex(randomBytes(16));
    await insert(old, 31);
    await insert(recent, 29);
    await insert(unpurged, null);
    await env.DB.prepare("INSERT INTO session_starts (ip_hash, at) VALUES ('a', ?), ('b', ?)")
      .bind(now - 2 * DAY, now - 60 * MINUTE)
      .run();
    await env.DB.prepare(
      `INSERT INTO retention_runs (job, started_at, finished_at, checked, acted, errors, note)
       VALUES ('expired', ?, ?, 0, 0, 0, 'old')`,
    )
      .bind(now - 31 * DAY, now - 31 * DAY)
      .run();

    await runCron(CRON.retention);

    const left = await env.DB.prepare("SELECT uid FROM sessions WHERE uid IN (?, ?, ?)")
      .bind(old, recent, unpurged)
      .all<{ uid: string }>();
    // A row marked as purged goes whatever its age; a live session's stays.
    expect(left.results.map((row) => row.uid)).toEqual([unpurged]);
    const starts = await env.DB.prepare("SELECT ip_hash FROM session_starts").all<{
      ip_hash: string;
    }>();
    const networks = starts.results.map((row) => row.ip_hash);
    expect(networks).toContain("b");
    expect(networks).not.toContain("a");
    const oldRuns = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM retention_runs WHERE note = 'old'",
    ).first<{ n: number }>();
    expect(oldRuns?.n).toBe(0);
    expect((await lastRun("retention"))?.acted).toBeGreaterThanOrEqual(4);
  });

  it("deletes a paid key two years after it ends, with its orders, devices and file rows", async () => {
    const now = Date.now();
    const plant = async (id: string, endedDaysAgo: number) => {
      const endedAt = now - endedDaysAgo * DAY;
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO passes (id, key_hash, plan_id, state, max_devices, storage_bytes, created_at, paid_at, expires_at)
           VALUES (?1, ?1, 'plus', 'active', 3, 1, ?2, ?2, ?3)`,
        ).bind(id, endedAt - 7 * DAY, endedAt),
        env.DB.prepare(
          `INSERT INTO orders (id, reference, offer_id, pass_id, kind, days, amount_vnd, provider, state, created_at, paid_at, applied_at)
           VALUES (?1, ?1, 'plus-7d-100gib', ?1, 'new', 7, 72000, 'sepay', 'paid', ?2, ?2, ?2)`,
        ).bind(id, endedAt - 7 * DAY),
        env.DB.prepare(
          `INSERT INTO pass_devices (id, pass_id, token_hash, label, created_at, last_seen_at)
           VALUES (?1, ?1, ?1, 'Chrome · macOS', ?2, ?2)`,
        ).bind(id, endedAt - 7 * DAY),
        env.DB.prepare(
          `INSERT INTO pass_files (pass_id, session_uid, file_id, bytes, expires_at)
           VALUES (?1, ?1, ?1, 1, ?2)`,
        ).bind(id, endedAt),
      ]);
    };
    await plant("ended-long-ago", 731);
    await plant("ended-lately", 700);

    await runCron(CRON.retention);

    for (const table of ["passes", "orders", "pass_devices"]) {
      const rows = await env.DB.prepare(
        `SELECT id FROM ${table} WHERE id IN ('ended-long-ago', 'ended-lately')`,
      ).all<{ id: string }>();
      expect(rows.results.map((row) => row.id)).toEqual(["ended-lately"]);
    }
    const files = await env.DB.prepare(
      "SELECT pass_id FROM pass_files WHERE pass_id IN ('ended-long-ago', 'ended-lately')",
    ).all<{ pass_id: string }>();
    expect(files.results.map((row) => row.pass_id)).toEqual(["ended-lately"]);
    expect((await lastRun("retention"))?.note).toContain("ended paid keys 1 (orders 1)");
  });
});

describe("the scheduler", () => {
  it("ignores an expression it does not know", async () => {
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM retention_runs").first<{
      n: number;
    }>();
    await runCron("0 0 1 1 *");
    const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM retention_runs").first<{
      n: number;
    }>();
    expect(after?.n).toBe(before?.n);
  });
});
