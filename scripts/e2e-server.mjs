#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { FRAMES } from "../apps/ui/src/bootstrap/frames.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const API = join(ROOT, "apps/server");
const UI = join(ROOT, "apps/ui");
const BUILD = process.env.WEB_BUILD_DIR ?? UI;
const STATE = join(ROOT, "e2e/.tmp/state");
const port = process.argv[2] ?? "8788";
const viewPort = process.argv[3] ?? "8789";
const chatPort = process.argv[4] ?? "8790";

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

function dev(cwd, ...args) {
  const worker = spawn(
    "npx",
    [...["wrangler", "dev", ...args], "--infer-origin-from-routes=false"],
    { cwd, stdio: "inherit" },
  );
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => worker.kill(signal));
  worker.on("exit", (code) => process.exit(code ?? 0));
}

dev(
  API,
  ...["-c", "wrangler.jsonc", "-c", "wrangler.jobs.jsonc"],
  ...["--port", port, "--persist-to", STATE, "--assets", join(BUILD, "dist")],
  ...["--var", "RATE_LIMIT:none", "--var", "PAYMENT:simulated", "--var", "BOT_CHECK:none"],
);
dev(
  UI,
  ...["-c", `${FRAMES["pdf-viewer"]}/wrangler.jsonc`],
  ...["--port", viewPort, "--inspector-port", "0"],
  ...["--assets", join(BUILD, "dist-frames/pdf-viewer")],
  ...["--var", `APP_ORIGIN:http://localhost:${port}`],
);
dev(
  UI,
  ...["-c", `${FRAMES.chat}/wrangler.jsonc`],
  ...["--port", chatPort, "--inspector-port", "0"],
  ...["--assets", join(BUILD, "dist-frames/chat")],
  ...["--var", `APP_ORIGIN:http://localhost:${port}`],
  ...["--var", "STEPX_SCRIPT:https://stepx.example/chat.js"],
);
