import type { JobsEnv } from "../env";
import { RetentionService } from "../service/retention.service";
import { errorMessage, log } from "../shared/log";

/**
 * The cron expressions of wrangler.jobs.jsonc, by job. The platform passes the
 * expression that fired, so these strings must match the configuration
 * exactly (scripts/check-structure.mjs checks that they do).
 */
export const CRON = {
  expired: "*/5 * * * *",
  orphans: "17 * * * *",
  retention: "41 3 * * *",
} as const;

/** Runs the sweep a cron expression names. */
export async function runCron(cron: string, env: JobsEnv): Promise<void> {
  const sweeps = new RetentionService(env);
  try {
    switch (cron) {
      case CRON.expired:
        await sweeps.sweepExpired();
        break;
      case CRON.orphans:
        await sweeps.sweepOrphans();
        break;
      case CRON.retention:
        await sweeps.sweepRetention();
        break;
      default:
        log.warn("cron.unknown", { cron });
    }
  } catch (error) {
    log.error("cron.failed", { cron, error: errorMessage(error) });
    // Rethrow so the run shows as failed in the platform's list of cron events.
    throw error;
  }
}
