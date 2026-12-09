import { runCron } from "./bootstrap/cron";
import type { JobsEnv } from "./config/env";
import { consumePurges } from "./features/retention/purge.consumer";

export default {
  async scheduled(controller, env) {
    await runCron(controller.cron, env);
  },

  async queue(batch, env) {
    await consumePurges(batch, env);
  },
} satisfies ExportedHandler<JobsEnv>;
