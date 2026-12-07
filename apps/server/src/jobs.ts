import type { JobsEnv } from "./env";
import { runCron } from "./job/cron";
import { consumePurges } from "./job/purge.consumer";

/**
 * The jobs Worker (wrangler.jobs.jsonc): the scheduled sweeps and the purge
 * queues' consumer, apart from the Worker that serves the app (index.ts). It
 * has no address of its own and holds no secret; it reaches the session
 * objects of the app Worker through its SESSIONS binding.
 */
export default {
  async scheduled(controller, env) {
    await runCron(controller.cron, env);
  },

  async queue(batch, env) {
    await consumePurges(batch, env);
  },
} satisfies ExportedHandler<JobsEnv>;
