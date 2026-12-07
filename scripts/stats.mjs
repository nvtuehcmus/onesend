#!/usr/bin/env node
/**
 * Prints the visit counter's daily totals (docs/ARCHITECTURE.md, "Visit
 * counter"): pages opened, browsers counted, and the most pages open at the
 * same time, per counting day (midnight to midnight in Vietnam, UTC+7).
 *
 * The counter's object copies its totals to D1 about once a minute, so the
 * last row can trail the footer by a minute. How many pages are open right now
 * is not stored; the footer of any page shows it.
 *
 * Usage, from the repository root. Reads the local development database
 * unless --remote is given (add --persist-to DIR for another local state folder):
 *
 *   npm run stats                  the last 30 days
 *   npm run stats -- --days 90     the last 90 days
 *   npm run stats -- --remote      the deployed site
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const API = fileURLToPath(new URL("../apps/server", import.meta.url));
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_DAYS = 3650;

function fail(message) {
  console.error(`stats: ${message}`);
  process.exit(1);
}

const { values: options } = parseArgs({
  options: {
    days: { type: "string", default: "30" },
    remote: { type: "boolean", default: false },
    "persist-to": { type: "string" },
  },
});

const days = Number(options.days);
if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
  fail(`--days must be a whole number from 1 to ${MAX_DAYS}`);
}

function target() {
  if (options.remote) return ["--remote"];
  if (options["persist-to"]) return ["--local", "--persist-to", options["persist-to"]];
  return ["--local"];
}

/** Runs read-only SQL on the database and returns the rows of each statement. */
function query(statements) {
  const run = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", "onesend", ...target(), "--command", statements, "--json"],
    { cwd: API, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    const output = `${run.stderr}${run.stdout}`;
    if (output.includes("no such table: visit_days")) {
      fail(
        "this database has no visit counter yet: apply migration 0012_visit_days " +
          "(the deploy does it first), then try again",
      );
    }
    fail(`wrangler failed:\n${output}`);
  }
  return JSON.parse(run.stdout).map((result) => result.results ?? []);
}

/** The time of day in Vietnam, `21:10`. */
function vietnamTime(at) {
  if (at === null) return "";
  return new Date(at + VIETNAM_OFFSET_MS).toISOString().slice(11, 16);
}

const number = new Intl.NumberFormat("en-US");

const [rows, [all]] = query(
  `SELECT day, views, visitors, peak_online, peak_at FROM visit_days ORDER BY day DESC LIMIT ${days};
   SELECT COUNT(*) AS days, COALESCE(SUM(views), 0) AS views, COALESCE(SUM(visitors), 0) AS visitors
     FROM visit_days;`,
);

if (rows.length === 0) {
  console.log("nothing counted yet");
  process.exit(0);
}

const table = [["day", "pages opened", "browsers", "most open at once (Vietnam time)"]];
for (const row of rows.reverse()) {
  let peak = number.format(row.peak_online);
  if (row.peak_at !== null) peak = `${peak} at ${vietnamTime(row.peak_at)}`;
  table.push([row.day, number.format(row.views), number.format(row.visitors), peak]);
}
const widths = table[0].map((_, column) => Math.max(...table.map((line) => line[column].length)));
for (const line of table) {
  console.log(
    line
      .map((cell, column) => {
        if (column === 0 || column === line.length - 1) return cell.padEnd(widths[column]);
        return cell.padStart(widths[column]);
      })
      .join("   ")
      .trimEnd(),
  );
}
let span = `${number.format(all.days)} days`;
if (all.days === 1) span = "1 day";
console.log(
  `\nsince counting began (${span}): ` +
    `${number.format(all.views)} pages opened, ${number.format(all.visitors)} browsers ` +
    "(each counted once a day; the footer's total)",
);
