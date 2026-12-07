#!/usr/bin/env node
/**
 * Starts the Workers for the browser tests, on storage and a port of their own.
 *
 * The tests create dozens of sessions from one address. Against the
 * development database they would use up its daily limit of sessions per
 * address (a second run on the same day was refused, and so was the developer
 * afterwards), and they would meet whatever earlier runs left behind. So every
 * run starts from an empty database and bucket under e2e/.tmp/state, and a
 * development server can stay up on its own port while the tests run.
 *
 * Limits are lifted for the run, all of which the API tests cover: the
 * platform's rate limiter is switched off, and the daily limit of sessions,
 * the hourly limit of failed entries per address and the burst of failed
 * entries that blocks an address are raised in this database's own settings
 * rows (limits are data; see docs/ARCHITECTURE.md).
 * Orders are paid with the simulated payment, as in local development.
 *
 * The PDF viewer's page (apps/view) and the chat's (apps/chat) are served on
 * ports of their own, so that they are other origins than the app's here too.
 * The app has to be built for them (VITE_VIEW_ORIGIN, VITE_CHAT_ORIGIN), into
 * the folder WEB_BUILD_DIR names: see playwright.config.ts. StepX's script is
 * at an address where there is nothing: a test answers with its own.
 *
 * Usage: node scripts/e2e-server.mjs [port] [port of the PDF viewer] [port of the chat]
 */
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const API = join(ROOT, "apps/server");
const VIEW = join(ROOT, "apps/view");
const CHAT = join(ROOT, "apps/chat");
const BUILD = process.env.WEB_BUILD_DIR ?? join(ROOT, "apps/web");
const STATE = join(ROOT, "e2e/.tmp/state");
const port = process.argv[2] ?? "8788";
const viewPort = process.argv[3] ?? "8789";
const chatPort = process.argv[4] ?? "8790";

/** Runs one wrangler command in apps/server and stops everything if it fails. */
function wrangler(...args) {
  const { status } = spawnSync("npx", ["wrangler", ...args], { cwd: API, stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
}

rmSync(STATE, { recursive: true, force: true });
wrangler("d1", "migrations", "apply", "onesend", "--local", "--persist-to", STATE);
wrangler(
  "d1",
  "execute",
  "onesend",
  "--local",
  "--persist-to",
  STATE,
  "--command",
  "UPDATE settings SET value = '100000' WHERE key IN ('max_sessions_per_ip_per_day', 'max_entry_misses_per_ip_per_hour', 'entry_burst_misses')",
);
// Every browser test uploads from the same address; the free daily allowance
// must not couple them either (1 PiB, far more than a run sends).
wrangler(
  "d1",
  "execute",
  "onesend",
  "--local",
  "--persist-to",
  STATE,
  "--command",
  "UPDATE settings SET value = '1125899906842624' WHERE key IN ('max_free_upload_bytes_per_day', 'max_free_upload_bytes_per_network_per_day')",
);

// A sponsor for the whole run, added the way an operator adds one, so the
// browser tests also cover the sponsor script (e2e/sponsor.spec.ts).
{
  const { status } = spawnSync(
    "node",
    [
      join(ROOT, "scripts/sponsor.mjs"),
      "add",
      ...["--persist-to", STATE, "--id", "e2e-sponsor", "--name", "Bưu Thiếp Co."],
      ...["--url", "https://sponsor.example/?utm_source=onesend"],
      ...["--logo", join(ROOT, "e2e/fixtures/sponsor-logo.png")],
      ...["--from", "2000-01-01", "--to", "2100-01-01"],
    ],
    { stdio: "inherit" },
  );
  if (status !== 0) process.exit(status ?? 1);
}

/** Starts `wrangler dev` in a Worker's folder. It ends with this script, and this script with it. */
function dev(cwd, ...args) {
  const worker = spawn(
    "npx",
    [
      ...["wrangler", "dev", ...args],
      // Without this, the Worker would see every request as one to the deployed
      // domain (the route in wrangler.jsonc) and refuse what only local runs allow.
      "--infer-origin-from-routes=false",
    ],
    { cwd, stdio: "inherit" },
  );
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => worker.kill(signal));
  worker.on("exit", (code) => process.exit(code ?? 0));
}

// Both Workers run, the app and the jobs (sweeps and the purge queue's
// consumer), so what a test deletes is deleted the way it is when deployed.
dev(
  API,
  ...["-c", "wrangler.jsonc", "-c", "wrangler.jobs.jsonc"],
  ...["--port", port, "--persist-to", STATE, "--assets", join(BUILD, "dist")],
  ...["--var", "RATE_LIMIT:none", "--var", "PAYMENT:simulated", "--var", "BOT_CHECK:none"],
);
dev(
  VIEW,
  ...["--port", viewPort, "--inspector-port", "0", "--assets", join(BUILD, "dist-view")],
  ...["--var", `APP_ORIGIN:http://localhost:${port}`],
);
dev(
  CHAT,
  ...["--port", chatPort, "--inspector-port", "0"],
  ...["--var", `APP_ORIGIN:http://localhost:${port}`],
  ...["--var", "STEPX_SCRIPT:https://stepx.example/chat.js"],
);
