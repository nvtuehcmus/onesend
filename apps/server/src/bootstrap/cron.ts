import type { JobsEnv } from "../config/env";
import { RetentionService } from "../features/retention/retention.service";
import { errorMessage, log } from "../shared/log";

export const CRON = {
  expired: "*/5 * * * *",
  orphans: "17 * * * *",
  retention: "41 3 * * *",
} as const;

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
    throw error;
  }
}
