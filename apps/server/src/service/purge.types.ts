import { SessionCode, z } from "@onesend/shared/contract";

import { blobKeys } from "../shared/provider/blob-store";

/**
 * The queues of wrangler.jobs.jsonc. A deletion that keeps failing moves from
 * the first to the second.
 */
export const PURGE_QUEUE = "onesend-purge";
export const PURGE_DEAD_LETTERS = "onesend-purge-dlq";

/**
 * File prefixes one message carries. A round lists and deletes each of them,
 * and a batch of messages runs in one invocation, which has a limit on calls.
 */
export const FILES_PER_JOB = 20;

/** Single blobs one message carries: one delete call, well under a message's 128 KB. */
export const BLOBS_PER_JOB = 500;

const Uid = z.string().regex(/^[0-9a-f]{32}$/);

/** True when every key lies inside the session's own prefix, and none is the prefix itself. */
function insideSession(uid: string, keys: readonly string[]): boolean {
  const prefix = blobKeys.session(uid);
  return keys.every((key) => key.startsWith(prefix) && key.length > prefix.length);
}

/**
 * One deletion handed to the purge queue. Every one is safe to do twice, and
 * none reaches outside the session it names.
 */
export const PurgeJob = z.discriminatedUnion("kind", [
  /**
   * A session to delete for good: sent by its object when it ends (owner,
   * expiry, burn), and by the five-minute sweep for one past its expiry.
   */
  z.object({ kind: z.literal("session"), uid: Uid, code: SessionCode }),
  /** Blobs under a session prefix that no live session claims (the hourly sweep). */
  z.object({ kind: z.literal("orphan"), uid: Uid }),
  /** The blobs of files a running session deleted, by file prefix. */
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
  /** Single blobs a running session no longer needs: entries of the Text a snapshot replaced. */
  z
    .object({
      kind: z.literal("blobs"),
      uid: Uid,
      keys: z.array(z.string()).min(1).max(BLOBS_PER_JOB),
    })
    .refine((job) => insideSession(job.uid, job.keys), "a blob outside its session"),
]);
export type PurgeJob = z.infer<typeof PurgeJob>;

/** What one round of a deletion leaves: nothing more, or another round after a delay. */
export type PurgeOutcome = { next: "done" } | { next: "again"; delaySeconds: number };
