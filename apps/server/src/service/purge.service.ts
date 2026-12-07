import type { JobsEnv } from "../env";
import { ConfigRepository } from "../repository/config.repository";
import { PurgeJobs } from "../repository/purge.repository";
import { SessionDirectory } from "../repository/session.repository";
import { database } from "../shared/database";
import { errorMessage, log } from "../shared/log";
import type { BlobStore } from "../shared/provider/blob-store";
import { blobKeys, createBlobStore, deletePrefix } from "../shared/provider/blob-store";
import { DAY_MS } from "../shared/util/time";
import type { PurgeJob, PurgeOutcome } from "./purge.types";
import { areAllOlderThan } from "./retention.policy";
import { listDigest } from "./util/list-digest";
import { inSends } from "./util/send-batches";

/**
 * A deletion still waiting after this long is sent again: its message may
 * have been lost. The queues keep a message 14 days (wrangler.jobs.jsonc).
 */
const RESEND_AFTER_MS = 14 * DAY_MS;

/** Listing pages one round of a session or a file deletes before it sends itself again. */
const PAGES_PER_ROUND = 5;

/** The longest a queue holds a message back. */
const MAX_DELAY_SECONDS = 24 * 60 * 60;

const DONE: PurgeOutcome = { next: "done" };
const AGAIN: PurgeOutcome = { next: "again", delaySeconds: 0 };

/** Another round once `ms` has passed. */
function againAfter(ms: number): PurgeOutcome {
  return { next: "again", delaySeconds: Math.min(MAX_DELAY_SECONDS, Math.ceil(ms / 1000)) };
}

/** The ledger key of a deletion (migration 0010): the same deletion always gets the same key. */
export async function purgeKey(job: PurgeJob): Promise<string> {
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

/**
 * Deletions of stored blobs, done through the purge queue so that none is
 * lost. The session objects and the sweeps record and send them (`enqueue`);
 * the jobs Worker's consumer does them, one round per message (`step`). A
 * round that fails is retried by the queue: three times a minute apart, then
 * every three hours from the dead letters (wrangler.jobs.jsonc).
 */
export class PurgeService {
  private readonly jobs: PurgeJobs;
  private readonly directory: SessionDirectory;
  private readonly config: ConfigRepository;
  private readonly blobs: BlobStore;

  constructor(private readonly env: JobsEnv) {
    this.jobs = new PurgeJobs(database(env));
    this.directory = new SessionDirectory(database(env));
    this.config = new ConfigRepository(database(env));
    this.blobs = createBlobStore(env);
  }

  /**
   * Records deletions and sends those not waiting already; one that waits
   * already counts as handed over. When a send fails, what it did not send
   * is given back to the ledger, so the next attempt sends it, and the error
   * is thrown. Returns how many were sent.
   */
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
    const sends = inSends(toSend, ([, job]) => JSON.stringify(job).length);
    for (const [index, send] of sends.entries()) {
      try {
        await this.env.PURGE.sendBatch(send.map(([, job]) => ({ body: job })));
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

  /** One round of a deletion; then records it done, or sends its next round. Throws when it cannot. */
  async step(job: PurgeJob): Promise<void> {
    const outcome = await this.run(job);
    if (outcome.next === "again") {
      await this.env.PURGE.send(job, { delaySeconds: outcome.delaySeconds });
      return;
    }
    await this.jobs.done(await purgeKey(job));
  }

  /** One round of a deletion. Throws when it cannot. */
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

  /**
   * A session to delete for good. Its object alone decides whether the
   * session has ended (`sweep`); this job then deletes what it stored:
   *
   * 1. the key slot first, so that what is left if a round fails is
   *    ciphertext that nothing can open;
   * 2. every blob under the session's prefix, a few pages per round;
   * 3. once the last upload grant issued before the end has expired, one more
   *    listing. Only an empty listing after that point is final: the
   *    directory row then goes, which frees the code, and what the object
   *    still keeps goes with it.
   */
  private async purgeSession(uid: string, code: string): Promise<PurgeOutcome> {
    const stub = this.env.SESSIONS.getByName(code);
    const answer = await stub.sweep(uid);
    if (answer.status === "live") {
      // The directory was out of date. Correct it; delete nothing.
      await this.directory.updateExpiry(uid, answer.expiresAt);
      return DONE;
    }
    if (answer.status === "unknown") {
      // No object holds this session. Remove what is left of it, and its
      // directory row once a listing comes back empty.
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

  /**
   * Blobs no live session claims. Only blobs older than the grace period go,
   * so a session still being created keeps its first upload; younger blobs
   * are left for a later sweep to find again.
   */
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

  /** The blobs of deleted files, prefix by prefix, a few pages per round. */
  private async purgeFiles(prefixes: readonly string[]): Promise<PurgeOutcome> {
    for (const prefix of prefixes) {
      const { done } = await deletePrefix(this.blobs, prefix, PAGES_PER_ROUND);
      if (!done) return AGAIN;
    }
    return DONE;
  }

  /** Single blobs, in one call. */
  private async purgeBlobs(keys: readonly string[]): Promise<PurgeOutcome> {
    await this.blobs.delete([...keys]);
    return DONE;
  }

  /** Gives sent-nothing keys back to the ledger, so the next attempt sends them. */
  private async giveBack(keys: readonly string[]): Promise<void> {
    try {
      await this.jobs.release(keys);
    } catch (error) {
      // They stay recorded, and are sent again once RESEND_AFTER_MS has passed.
      log.error("purge.release_failed", { jobs: keys.length, error: errorMessage(error) });
    }
  }
}
