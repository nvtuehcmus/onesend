#!/usr/bin/env node
// Deploys onesend.click in the order its parts need each other: the database
// schema, then the pages the app shows in frames, then the app, then the jobs
// Worker, which reaches the app's session objects (the README, "Deploy to your
// own Cloudflare account"). Run it from the repository root after `npm run build`:
//
//   node scripts/deploy.mjs                     deploy
//   node scripts/deploy.mjs --dry-run           change nothing: list the migrations
//                                               that would run, bundle every Worker
//   node scripts/deploy.mjs --profile onesend   sign in with a Wrangler profile;
//                                               CI signs in with CLOUDFLARE_API_TOKEN
//
// Before it changes anything it reads which version of each Worker is live, so a
// failed sign-in stops it with nothing touched. It stops at the first failure.
// Either way it ends with the version each Worker had before and the command that
// puts that version back, in the job summary when it runs in GitHub Actions.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FRAMES } from "../apps/ui/src/bootstrap/frames.mjs";

// Wrangler runs in a package's folder and reads a configuration relative to it,
// as the README's commands do: the frames' pages from apps/ui, the rest from
// apps/server. Wrangler resolves a configuration from its package's folder even
// when started deeper, so it must be named from there.
const DATABASE = "onesend";
const DATABASE_TARGET = { folder: "apps/server", config: "wrangler.jsonc" };

const WORKERS = [
  ...Object.entries(FRAMES).map(([frame, plugin]) => ({
    part: frame,
    folder: "apps/ui",
    config: `${plugin}/wrangler.jsonc`,
    built: `apps/ui/dist-frames/${frame}/index.html`,
  })),
  {
    part: "app",
    folder: "apps/server",
    config: "wrangler.jsonc",
    // The last file the build writes into dist/: without it a session's address answers 404.
    built: "apps/ui/dist/_redirects",
  },
  { part: "jobs", folder: "apps/server", config: "wrangler.jobs.jsonc", built: null },
];

function fromRoot(target) {
  return `${target.folder}/${target.config}`;
}

const dryRun = process.argv.includes("--dry-run");
const profile = [];
const profileAt = process.argv.indexOf("--profile");
if (profileAt !== -1) {
  const name = process.argv[profileAt + 1];
  if (name === undefined || name.startsWith("--")) {
    console.error("--profile needs the profile's name, as in --profile onesend");
    process.exit(1);
  }
  profile.push("--profile", name);
}

function section(title) {
  console.log(`\n── ${title} ${"─".repeat(Math.max(0, 60 - title.length))}`);
}

function wrangler(target, args, options = {}) {
  let stdio = "inherit";
  if (options.capture) stdio = ["ignore", "pipe", "inherit"];
  return spawnSync("npx", ["wrangler", ...args, "-c", target.config, ...profile], {
    cwd: target.folder,
    stdio,
    encoding: "utf8",
    env: { ...process.env, ...options.env },
  });
}

function commit() {
  const fromCi = process.env.GITHUB_SHA ?? "";
  if (fromCi !== "") return fromCi;
  return spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
}

function liveVersion(worker) {
  const result = wrangler(worker, ["deployments", "status", "--json"], { capture: true });
  if (result.status !== 0) return null;
  const text = result.stdout;
  try {
    const deployment = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    let live = null;
    for (const version of deployment.versions ?? []) {
      if (live === null || version.percentage > live.percentage) live = version;
    }
    return live?.version_id ?? null;
  } catch {
    return null;
  }
}

function deployedVersion(outputFile) {
  if (!existsSync(outputFile)) return null;
  for (const line of readFileSync(outputFile, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const entry = JSON.parse(line);
    if (entry.type === "deploy") return entry.version_id ?? null;
  }
  return null;
}

function short(version) {
  if (version === null) return "—";
  return `\`${version.slice(0, 8)}\``;
}

function report(sha, rows, restorePoint) {
  let title = `Deploy of ${sha.slice(0, 7)}`;
  if (dryRun) title = `Dry run of ${sha.slice(0, 7)}: nothing was changed`;
  const lines = [`## ${title}`, ""];
  lines.push(
    "| Part | Configuration | Live before | Live now | |",
    "| --- | --- | --- | --- | --- |",
  );
  for (const row of rows) {
    const cells = [row.part, `\`${row.config}\``, short(row.before), short(row.after), row.state];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  // A failed deploy may have left its new version live, so it is put back too.
  const touched = rows.filter(
    (row) => row.state === "failed" || (row.after !== null && row.after !== row.before),
  );
  if (!dryRun && touched.length > 0) {
    lines.push(
      "",
      "To put a Worker back, from the repository root, signed in to the onesend account:",
    );
    lines.push("", "```bash");
    for (const row of [...touched].reverse()) {
      lines.push(`npx wrangler rollback ${row.before} -c ${row.config}`);
    }
    lines.push("```");
  }
  if (restorePoint !== null) {
    lines.push("", "The migrations ran after this moment. Only if one of them must be undone:");
    lines.push("", "```bash");
    lines.push(
      `npx wrangler d1 time-travel restore ${DATABASE} --timestamp=${restorePoint} -c ${fromRoot(DATABASE_TARGET)}`,
    );
    lines.push("```");
  }
  const text = lines.join("\n");
  section("summary");
  console.log(text);
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) appendFileSync(summaryFile, `${text}\n`);
}

const missing = WORKERS.filter((worker) => worker.built !== null && !existsSync(worker.built));
if (missing.length > 0) {
  for (const worker of missing) console.error(`missing ${worker.built}: run npm run build first`);
  process.exit(1);
}

const sha = commit();
const rows = WORKERS.map((worker) => ({
  part: worker.part,
  config: fromRoot(worker),
  before: null,
  after: null,
  state: "not reached",
}));
let restorePoint = null;
let failed = false;

section("live versions");
for (const [index, worker] of WORKERS.entries()) {
  rows[index].before = liveVersion(worker);
  if (rows[index].before === null) {
    console.error(`could not read the live version of ${worker.part} (${fromRoot(worker)})`);
    rows[index].state = "unreadable";
    failed = true;
  } else {
    console.log(`${worker.part.padEnd(11)} ${rows[index].before}`);
  }
}

if (!failed) {
  section("database");
  let action = "apply";
  if (dryRun) {
    action = "list";
  } else {
    restorePoint = new Date().toISOString();
  }
  const result = wrangler(DATABASE_TARGET, ["d1", "migrations", action, DATABASE, "--remote"]);
  if (result.status !== 0) failed = true;
}

const outputs = mkdtempSync(join(tmpdir(), "onesend-deploy-"));
let message = `commit ${sha.slice(0, 7)}`;
if (process.env.GITHUB_RUN_ID) message += `, run ${process.env.GITHUB_RUN_ID}`;
for (const [index, worker] of WORKERS.entries()) {
  if (failed) break;
  section(worker.part);
  if (dryRun) {
    const result = wrangler(worker, ["deploy", "--dry-run"]);
    rows[index].state = "bundled";
    if (result.status !== 0) {
      rows[index].state = "failed";
      failed = true;
    }
    continue;
  }
  const outputFile = join(outputs, `${worker.part}.ndjson`);
  const args = ["deploy", "--tag", sha.slice(0, 7), "--message", message];
  const result = wrangler(worker, args, { env: { WRANGLER_OUTPUT_FILE_PATH: outputFile } });
  rows[index].after = deployedVersion(outputFile);
  rows[index].state = "deployed";
  if (result.status !== 0) {
    rows[index].state = "failed";
    failed = true;
  }
}

report(sha, rows, restorePoint);
let exitCode = 0;
if (failed) exitCode = 1;
process.exit(exitCode);
