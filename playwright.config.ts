import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const PORT = 8788;
const VIEW_PORT = 8789;
export const CHAT_PORT = 8790;

// On CI a failed test runs once more; one that passes then is reported as flaky.
let retries = 0;
if (process.env.CI) retries = 1;

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries,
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
    command: `npm run setup && npm run build -w @onesend/ui && node scripts/e2e-server.mjs ${PORT} ${VIEW_PORT} ${CHAT_PORT}`,
    url: `http://localhost:${PORT}/api/config`,
    reuseExistingServer: false,
    env: {
      VITE_GA_MEASUREMENT_ID: "",
      VITE_VIEW_ORIGIN: `http://localhost:${VIEW_PORT}`,
      VITE_CHAT_ORIGIN: `http://localhost:${CHAT_PORT}`,
      WEB_BUILD_DIR: path.join(import.meta.dirname, "e2e/.tmp/build"),
    },
    timeout: 180_000,
  },
});
