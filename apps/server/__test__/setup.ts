import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

// Each test file gets its own empty storage; give it the schema and seed rows.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// The tests of a file share that storage: each starts with no deletion waiting
// in the purge queue's ledger, and with no failed entry counted or block held
// against any network, whatever an earlier one left there. Without this, the
// failures that several tests make on purpose from the same address would add
// up to a burst that blocks it for the tests after them.
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM purge_jobs"),
    env.DB.prepare("DELETE FROM entry_misses"),
    env.DB.prepare("DELETE FROM entry_blocks"),
  ]);
});
