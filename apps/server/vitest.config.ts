import path from "node:path";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "src/modules/database/migrations"),
          ),
          SIGNING_KEY: "test-signing-key",
          IP_HASH_KEY: "test-ip-hash-key",
          TURNSTILE_SECRET_KEY: "",
          BOT_CHECK: "none",
          RATE_LIMIT: "none",
          PAYMENT: "simulated",
        },
      },
    })),
  ],
  test: {
    name: "server",
    include: ["src/**/__test__/**/*.test.ts", "__test__/**/*.test.ts"],
    exclude: ["src/shared/{contract,protocol}/**"],
    setupFiles: ["./__test__/setup.ts"],
  },
});
