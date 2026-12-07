import type { JobsEnv } from "../env";
import { PurgeService } from "../service/purge.service";
import { PURGE_DEAD_LETTERS, PurgeJob } from "../service/purge.types";
import { errorMessage, log } from "../shared/log";

/**
 * The consumer of both purge queues (wrangler.jobs.jsonc): reads each
 * message, runs one round of its deletion and acknowledges it. A round that
 * fails is retried by the queue with the consumer's `retry_delay`: three times
 * a minute apart on `onesend-purge`, then every three hours from
 * `onesend-purge-dlq`.
 */
export async function consumePurges(batch: MessageBatch<unknown>, env: JobsEnv): Promise<void> {
  const purges = new PurgeService(env);
  const deadLetters = batch.queue === PURGE_DEAD_LETTERS;
  for (const message of batch.messages) {
    const parsed = PurgeJob.safeParse(message.body);
    if (!parsed.success) {
      // Nothing can make it valid later: drop it, and say so.
      log.error("purge.bad_message", { queue: batch.queue, id: message.id });
      message.ack();
      continue;
    }
    const job = parsed.data;
    try {
      await purges.step(job);
      message.ack();
    } catch (error) {
      const fields = {
        kind: job.kind,
        uid: job.uid,
        queue: batch.queue,
        attempts: message.attempts,
        error: errorMessage(error),
      };
      // A first failure may be passing; one that reached the dead letters is not.
      if (deadLetters) log.error("purge.failed", fields);
      else log.warn("purge.failed", fields);
      message.retry();
    }
  }
}
