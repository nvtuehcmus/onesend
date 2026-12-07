#!/usr/bin/env node
/**
 * The one command that says whether the repository is healthy. CI runs it,
 * and it is the same command to run before sending a change.
 *
 * Usage: npm run ci            static checks, tests, builds
 *        npm run ci -- --e2e   the above, then the browser tests
 */
import { spawnSync } from "node:child_process";

const steps = [
  ["format", "npx", ["prettier", "--check", "."]],
  ["structure", "node", ["scripts/check-structure.mjs"]],
  ["lint", "npx", ["eslint", "."]],
  ["typecheck", "npx", ["turbo", "typecheck"]],
  // The files no workspace owns: the browser tests and the configuration at the root.
  ["types:root", "npx", ["tsc", "-p", "tsconfig.json"]],
  ["test", "npx", ["vitest", "run"]],
  ["build", "npx", ["turbo", "build"]],
];
if (process.argv.includes("--e2e")) steps.push(["e2e", "npx", ["playwright", "test"]]);

const results = [];
for (const [name, command, args] of steps) {
  console.log(`\n── ${name} ${"─".repeat(Math.max(0, 60 - name.length))}`);
  const started = Date.now();
  const { status } = spawnSync(command, args, { stdio: "inherit" });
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
