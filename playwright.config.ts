import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

/** Not the development server's port (8787), so the two can run side by side. */
const PORT = 8788;
/** The PDF viewer's page, on an origin of its own as when deployed. */
const VIEW_PORT = 8789;
/** The chat's page likewise. */
export const CHAT_PORT = 8790;

/**
 * End-to-end tests drive real browsers against the real Worker, running
 * locally under `wrangler dev` with simulated R2, D1 and Durable Objects, and
 * serving the built web app. Nothing is mocked. The Worker is started for the
 * run on empty storage of its own; see scripts/e2e-server.mjs.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  // One local runtime with shared storage: run the files one after another.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `npm run setup && npm run build -w @onesend/web && node scripts/e2e-server.mjs ${PORT} ${VIEW_PORT} ${CHAT_PORT}`,
    url: `http://localhost:${PORT}/api/config`,
    // Always a fresh server: one left over from another run would bring its storage with it.
    reuseExistingServer: false,
    env: {
      // A build without analytics, whatever apps/web/.env.production.local names: the tests
      // load nothing from Google and send nothing to the site's property.
      VITE_GA_MEASUREMENT_ID: "",
      VITE_VIEW_ORIGIN: `http://localhost:${VIEW_PORT}`,
      VITE_CHAT_ORIGIN: `http://localhost:${CHAT_PORT}`,
      // Built apart, so that what is in apps/web/dist stays what is deployed.
      WEB_BUILD_DIR: path.join(import.meta.dirname, "e2e/.tmp/build"),
    },
    timeout: 180_000,
  },
});
