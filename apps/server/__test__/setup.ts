import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM purge_jobs"),
    env.DB.prepare("DELETE FROM entry_misses"),
    env.DB.prepare("DELETE FROM entry_blocks"),
  ]);
});
