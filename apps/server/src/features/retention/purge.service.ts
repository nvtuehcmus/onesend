import type { JobsEnv } from "../../config/env";
import { database } from "../../modules/database";
import type { JobQueue } from "../../modules/queue";
import { createQueue, inSends } from "../../modules/queue";
import type { BlobStore } from "../../modules/storage";
import { blobKeys, createBlobStore, deletePrefix } from "../../modules/storage";
import { SessionCode, z } from "../../shared/contract";
import { errorMessage, log } from "../../shared/log";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { DAY_MS } from "../../shared/util/time";
import { SessionDirectory } from "../session/session.repository";
import { PurgeJobs } from "./purge.repository";
import { listDigest } from "./util/list-digest";

export const PURGE_QUEUE = "onesend-purge";
export const PURGE_DEAD_LETTERS = "onesend-purge-dlq";

export const FILES_PER_JOB = 20;

export const BLOBS_PER_JOB = 500;

const Uid = z.string().regex(/^[0-9a-f]{32}$/);

function insideSession(uid: string, keys: readonly string[]): boolean {
  const prefix = blobKeys.session(uid);
  return keys.every((key) => key.startsWith(prefix) && key.length > prefix.length);
}

export const PurgeJob = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session"), uid: Uid, code: SessionCode }),
  z.object({ kind: z.literal("orphan"), uid: Uid }),
  z
    .object({
      kind: z.literal("files"),
      uid: Uid,
      prefixes: z.array(z.string()).min(1).max(FILES_PER_JOB),
    })
    .refine(
      (job) =>
        insideSession(job.uid, job.prefixes) &&
        job.prefixes.every((prefix) => prefix.endsWith("/")),
      "a file prefix outside its session",
    ),
  z
    .object({
      kind: z.literal("blobs"),
      uid: Uid,
      keys: z.array(z.string()).min(1).max(BLOBS_PER_JOB),
    })
    .refine((job) => insideSession(job.uid, job.keys), "a blob outside its session"),
]);
export type PurgeJob = z.infer<typeof PurgeJob>;

type PurgeOutcome = { next: "done" } | { next: "again"; delaySeconds: number };

const RESEND_AFTER_MS = 14 * DAY_MS;

const PAGES_PER_ROUND = 5;

const MAX_DELAY_SECONDS = 24 * 60 * 60;

const DONE: PurgeOutcome = { next: "done" };
const AGAIN: PurgeOutcome = { next: "again", delaySeconds: 0 };

function againAfter(ms: number): PurgeOutcome {
  return { next: "again", delaySeconds: Math.min(MAX_DELAY_SECONDS, Math.ceil(ms / 1000)) };
}

async function purgeKey(job: PurgeJob): Promise<string> {
  switch (job.kind) {
    case "session":
    case "orphan":
      return `${job.kind}:${job.uid}`;
    case "files":
      return `files:${job.uid}:${await listDigest(job.prefixes)}`;
    case "blobs":
      return `blobs:${job.uid}:${await listDigest(job.keys)}`;
  }
}

export function areAllOlderThan(
  blobs: readonly { uploadedAt: number }[],
  now: number,
  graceSeconds: number,
): boolean {
  const newest = now - graceSeconds * 1000;
  return blobs.every((blob) => blob.uploadedAt <= newest);
}

export class PurgeService {
  private readonly jobs: PurgeJobs;
  private readonly directory: SessionDirectory;
  private readonly config: ConfigRepository;
  private readonly blobs: BlobStore;
  private readonly queue: JobQueue<PurgeJob>;

  constructor(private readonly env: JobsEnv) {
    this.jobs = new PurgeJobs(database(env));
    this.directory = new SessionDirectory(database(env));
    this.config = new ConfigRepository(database(env));
    this.blobs = createBlobStore(env);
    this.queue = createQueue(env);
  }

  async enqueue(jobs: readonly PurgeJob[], now: number): Promise<number> {
    const byKey = new Map<string, PurgeJob>();
    for (const job of jobs) byKey.set(await purgeKey(job), job);
    if (byKey.size === 0) return 0;
    const claimed = new Set(
      await this.jobs.claim(
        [...byKey].map(([key, job]) => ({ key, job: JSON.stringify(job) })),
        now,
        now - RESEND_AFTER_MS,
      ),
    );
    const toSend = [...byKey].filter(([key]) => claimed.has(key));
    const sends = inSends(toSend, ([, job]) => JSON.stringify(job).length, this.queue.limits);
    for (const [index, send] of sends.entries()) {
      try {
        await this.queue.sendBatch(send.map(([, job]) => job));
      } catch (error) {
        await this.giveBack(
          sends
            .slice(index)
            .flat()
            .map(([key]) => key),
        );
        throw error;
      }
    }
    return toSend.length;
  }

  async step(job: PurgeJob): Promise<void> {
    const outcome = await this.run(job);
    if (outcome.next === "again") {
      await this.queue.send(job, outcome.delaySeconds);
      return;
    }
    await this.jobs.done(await purgeKey(job));
  }

  async run(job: PurgeJob): Promise<PurgeOutcome> {
    switch (job.kind) {
      case "session":
        return this.purgeSession(job.uid, job.code);
      case "orphan":
        return this.purgeOrphan(job.uid);
      case "files":
        return this.purgeFiles(job.prefixes);
      case "blobs":
        return this.purgeBlobs(job.keys);
    }
  }

  private async purgeSession(uid: string, code: string): Promise<PurgeOutcome> {
    const stub = this.env.SESSIONS.getByName(code);
    const answer = await stub.sweep(uid);
    if (answer.status === "live") {
      await this.directory.updateExpiry(uid, answer.expiresAt);
      return DONE;
    }
    if (answer.status === "unknown") {
      const { done } = await deletePrefix(this.blobs, blobKeys.session(uid), PAGES_PER_ROUND);
      if (!done) return AGAIN;
      await this.directory.forget(uid);
      return DONE;
    }

    await deletePrefix(this.blobs, blobKeys.slot(uid), PAGES_PER_ROUND);
    const { done } = await deletePrefix(this.blobs, blobKeys.session(uid), PAGES_PER_ROUND);
    if (!done) return AGAIN;
    const now = Date.now();
    if (now < answer.settleAt) return againAfter(answer.settleAt - now);

    await this.directory.forget(uid);
    await stub.finishPurge(uid);
    log.info("session.purged", {
      uid,
      reason: answer.reason,
      seconds: Math.round((now - answer.startedAt) / 1000),
    });
    return DONE;
  }

  private async purgeOrphan(uid: string): Promise<PurgeOutcome> {
    const settings = await this.config.settings();
    const { blobs } = await this.blobs.list({
      prefix: blobKeys.session(uid),
      limit: this.blobs.limits.deleteBatch,
    });
    if (blobs.length === 0) return DONE;
    if (!areAllOlderThan(blobs, Date.now(), settings.orphanGraceSeconds)) return DONE;
    await this.blobs.delete(blobs.map((blob) => blob.key));
    log.warn("purge.orphan_deleted", { uid, objects: blobs.length });
    if (blobs.length < this.blobs.limits.deleteBatch) return DONE;
    return AGAIN;
  }

  private async purgeFiles(prefixes: readonly string[]): Promise<PurgeOutcome> {
    for (const prefix of prefixes) {
      const { done } = await deletePrefix(this.blobs, prefix, PAGES_PER_ROUND);
      if (!done) return AGAIN;
    }
    return DONE;
  }

  private async purgeBlobs(keys: readonly string[]): Promise<PurgeOutcome> {
    await this.blobs.delete([...keys]);
    return DONE;
  }

  private async giveBack(keys: readonly string[]): Promise<void> {
    try {
      await this.jobs.release(keys);
    } catch (error) {
      log.error("purge.release_failed", { jobs: keys.length, error: errorMessage(error) });
    }
  }
}
