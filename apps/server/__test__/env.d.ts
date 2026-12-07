/** Test-only binding: the D1 migrations read by vitest.config.ts and applied in setup.ts. */
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
