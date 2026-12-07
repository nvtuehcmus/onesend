import path from "node:path";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/**
 * API tests run inside the Workers runtime, against local simulations of the
 * Durable Object, R2 and D1 bindings declared in wrangler.jsonc. Storage is
 * isolated per test file.
 */
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "src/shared/database/migrations"),
          ),
          SIGNING_KEY: "test-signing-key",
          IP_HASH_KEY: "test-ip-hash-key",
          TURNSTILE_SECRET_KEY: "",
          // The deployed instance turns the bot check on. Tests run without it;
          // the gate's own test passes the setting to the app directly.
          BOT_CHECK: "none",
          // The platform's rate limiter is approximate by design; tests that
          // need a limit exercise the gate with a stand-in instead.
          RATE_LIMIT: "none",
          // Orders are settled by the stand-in; the tests' origin is a .test host.
          PAYMENT: "simulated",
        },
      },
    })),
  ],
  test: {
    name: "server",
    include: ["src/**/__test__/**/*.test.ts", "__test__/**/*.test.ts"],
    setupFiles: ["./__test__/setup.ts"],
  },
});
