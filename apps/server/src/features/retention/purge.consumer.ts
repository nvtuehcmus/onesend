import type { JobsEnv } from "../../config/env";
import { errorMessage, log } from "../../shared/log";
import { PURGE_DEAD_LETTERS, PurgeJob, PurgeService } from "./purge.service";

export async function consumePurges(batch: MessageBatch<unknown>, env: JobsEnv): Promise<void> {
  const purges = new PurgeService(env);
  const deadLetters = batch.queue === PURGE_DEAD_LETTERS;
  for (const message of batch.messages) {
    const parsed = PurgeJob.safeParse(message.body);
    if (!parsed.success) {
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
      if (deadLetters) log.error("purge.failed", fields);
      else log.warn("purge.failed", fields);
      message.retry();
    }
  }
}
