#!/usr/bin/env node
import { spawnSync } from "node:child_process";

import { FRAMES } from "../apps/ui/src/bootstrap/frames.mjs";

const steps = [
  ["format", "npx", ["prettier", "--check", "."]],
  ["structure", "node", ["scripts/check-structure.mjs"]],
  // Lint reads the Worker types, and worker-configuration.d.ts is generated, not kept in git.
  ["types", "npm", ["run", "types", "-w", "@onesend/server"]],
  ["lint", "npx", ["eslint", "."]],
  ["typecheck", "npx", ["turbo", "typecheck"]],
  ["types:root", "npx", ["tsc", "-p", "tsconfig.json"]],
  ["test", "npx", ["vitest", "run"]],
  ["build", "npx", ["turbo", "build"]],
  // From apps/ui, as deploy.mjs runs them: from the root, npx would take any
  // wrangler on the PATH whenever npm does not hoist the package's own.
  ...Object.entries(FRAMES).map(([frame, plugin]) => [
    frame,
    "npx",
    ["wrangler", "deploy", "--dry-run", "-c", `${plugin}/wrangler.jsonc`],
    { cwd: "apps/ui" },
  ]),
  ["audit", "npm", ["audit", "--omit=dev"]],
  // The dev tools run here and on the machine that deploys, which holds the
  // Cloudflare token: they fail the run on a critical vulnerability.
  ["audit:all", "npm", ["audit", "--audit-level=critical"]],
  // Every installed package must carry the npm registry's signature.
  ["signatures", "npm", ["audit", "signatures"]],
];
if (process.argv.includes("--e2e")) steps.push(["e2e", "npx", ["playwright", "test"]]);

const results = [];
for (const [name, command, args, options] of steps) {
  console.log(`\n── ${name} ${"─".repeat(Math.max(0, 60 - name.length))}`);
  const started = Date.now();
  const { status } = spawnSync(command, args, { stdio: "inherit", ...options });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  results.push({ name, ok: status === 0, seconds });
  if (status !== 0) break;
}

console.log("\n── summary ────────────────────────────────────────────────────");
for (const { name, ok, seconds } of results) {
  let verdict = "FAIL";
  if (ok) verdict = "ok  ";
  console.log(`${verdict}  ${name.padEnd(11)} ${seconds}s`);
}
const failed = results.some((result) => !result.ok);
const skipped = steps.length - results.length;
if (skipped > 0) console.log(`      ${skipped} later step(s) not run`);
let exitCode = 0;
if (failed) exitCode = 1;
process.exit(exitCode);
