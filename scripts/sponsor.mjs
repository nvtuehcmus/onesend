#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const API = fileURLToPath(new URL("../apps/server", import.meta.url));

const ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MAX_NAME = 60;
const MAX_ADDRESS = 500;
const MAX_LOGO_BYTES = 100 * 1024;

function fail(message) {
  console.error(`sponsor: ${message}`);
  process.exit(1);
}

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    id: { type: "string" },
    name: { type: "string" },
    url: { type: "string" },
    logo: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    remote: { type: "boolean", default: false },
    "persist-to": { type: "string" },
  },
});
const [command, argument] = positionals;

function addressWith(value, protocols, what) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${what} is not an address: ${value}`);
  }
  if (!protocols.includes(url.protocol)) fail(`${what} must start with ${protocols.join(" or ")}`);
  if (value.length > MAX_ADDRESS) fail(`${what} is longer than ${MAX_ADDRESS} characters`);
  return value;
}

function sponsorId(value) {
  if (!value || !ID.test(value)) {
    fail("give an id of lowercase letters, digits and dashes, such as acme-2026-12");
  }
  return value;
}

function moment(value, what) {
  let time = NaN;
  if (value !== undefined) time = Date.parse(value);
  if (Number.isNaN(time)) fail(`${what} is not a date: ${value ?? "(missing)"}`);
  return time;
}

function sniffLogoType(bytes) {
  const at = (offset, text) =>
    bytes.subarray(offset, offset + text.length).toString("latin1") === text;
  if (at(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(4, "ftyp") && (at(8, "avif") || at(8, "avis"))) return "image/avif";
  return null;
}

const sql = (text) => `'${String(text).replaceAll("'", "''")}'`;

function target() {
  if (options.remote) return ["--remote"];
  if (options["persist-to"]) return ["--local", "--persist-to", options["persist-to"]];
  return ["--local"];
}

function execute(statements, { asFile = false } = {}) {
  const wrangler = (input) =>
    spawnSync(
      "npx",
      ["wrangler", "d1", "execute", "onesend", ...target(), ...input, "--json", "--yes"],
      {
        cwd: API,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
  let run;
  if (asFile) {
    const dir = mkdtempSync(join(tmpdir(), "onesend-sponsor-"));
    const file = join(dir, "statements.sql");
    writeFileSync(file, statements);
    try {
      run = wrangler(["--file", file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    run = wrangler(["--command", statements]);
  }
  if (run.status !== 0) fail(`wrangler failed:\n${run.stderr || run.stdout}`);
  return JSON.parse(run.stdout).map((result) => result.results ?? []);
}

const iso = (time) => new Date(time).toISOString().replace(".000Z", "Z");

function add() {
  const id = sponsorId(options.id);
  const name = options.name?.trim() ?? "";
  if (name.length < 1 || name.length > MAX_NAME) fail(`give a name of 1 to ${MAX_NAME} characters`);
  const url = addressWith(options.url ?? "", ["https:"], "--url");
  const from = moment(options.from, "--from");
  const to = moment(options.to, "--to");
  if (to <= from) fail("--to must be after --from");
  if (!options.logo) fail("give the logo file with --logo");
  const logo = readFileSync(options.logo);
  if (logo.length === 0 || logo.length > MAX_LOGO_BYTES) {
    fail(`the logo is ${logo.length} bytes; it must be 1 to ${MAX_LOGO_BYTES}`);
  }
  const type = sniffLogoType(logo);
  if (!type) fail("the logo must be a PNG, JPEG, WebP or AVIF image (no SVG)");

  execute(
    `INSERT INTO sponsors (id, name, url, logo, logo_type, starts_at, ends_at, created_at)
     VALUES (${sql(id)}, ${sql(name)}, ${sql(url)}, X'${logo.toString("hex")}', ${sql(type)},
             ${from}, ${to}, ${Date.now()});`,
    { asFile: true },
  );
  console.log(`added ${id}: shown from ${iso(from)} until ${iso(to)}`);
}

function list() {
  const [rows] = execute(
    `SELECT id, name, url, logo_type, length(logo) AS logo_bytes, starts_at, ends_at
       FROM sponsors ORDER BY starts_at, id;`,
  );
  if (rows.length === 0) return console.log("no sponsors");
  const now = Date.now();
  const shown = rows.filter((row) => row.starts_at <= now && row.ends_at > now).at(-1)?.id;
  for (const row of rows) {
    let state;
    if (row.id === shown) state = "shown now";
    else if (row.ends_at <= now) state = "ended";
    else if (row.starts_at > now) state = "upcoming";
    else state = "covered by a later one";
    console.log(
      `${row.id}  ${state}\n  ${row.name}\n  ${row.url}\n  ${iso(row.starts_at)} → ${iso(row.ends_at)}` +
        `  ·  ${row.logo_type}, ${row.logo_bytes} bytes`,
    );
  }
}

function views() {
  let where = "";
  if (argument) where = `WHERE sponsor_id = ${sql(sponsorId(argument))}`;
  const [rows] = execute(
    `SELECT sponsor_id, day, views FROM sponsor_views ${where} ORDER BY sponsor_id, day;`,
  );
  if (rows.length === 0) return console.log("no views counted");
  const totals = new Map();
  for (const row of rows) {
    console.log(`${row.sponsor_id}  ${row.day}  ${row.views}`);
    totals.set(row.sponsor_id, (totals.get(row.sponsor_id) ?? 0) + row.views);
  }
  for (const [id, total] of totals) console.log(`${id}  total  ${total}`);
}

function end() {
  const id = sponsorId(argument);
  const now = Date.now();
  const [rows] = execute(
    `UPDATE sponsors SET ends_at = ${now}
      WHERE id = ${sql(id)} AND starts_at < ${now} AND ends_at > ${now}
      RETURNING id;`,
  );
  let message = `${id} is not in its period now. To cancel one that has not started, remove it.`;
  if (rows.length > 0) message = `ended ${id}`;
  console.log(message);
}

function remove() {
  const id = sponsorId(argument);
  const [, rows] = execute(
    `DELETE FROM sponsor_views WHERE sponsor_id = ${sql(id)};
     DELETE FROM sponsors WHERE id = ${sql(id)} RETURNING id;`,
  );
  let message = `${id} does not exist`;
  if (rows.length > 0) message = `removed ${id} and its view counts`;
  console.log(message);
}

function contact() {
  if (!argument) fail("give an https or mailto address, or none");
  let value = "";
  if (argument !== "none") value = addressWith(argument, ["https:", "mailto:"], "the address");
  execute(
    `UPDATE settings SET value = ${sql(JSON.stringify(value))} WHERE key = 'sponsor_contact';`,
  );
  let message = "the support dialog invites no sponsor";
  if (value) message = `the support dialog now invites sponsors to ${value}`;
  console.log(message);
}

function donate() {
  if (!argument) fail('give the content of a donation transfer, such as "UNG HO ONESEND", or none');
  let value = "";
  if (argument !== "none") value = argument.trim().replace(/\s+/g, " ");
  if (value && !/^[0-9A-Za-z ]{1,25}$/.test(value)) {
    fail("the content must be 1 to 25 letters (without accents), digits or spaces");
  }
  execute(`UPDATE settings SET value = ${sql(JSON.stringify(value))} WHERE key = 'donation_memo';`);
  let message = "the support dialog offers no transfer";
  if (value) message = `donations are transfers with the content "${value}"`;
  console.log(message);
}

const commands = { add, list, views, end, remove, contact, donate };
if (!commands[command]) {
  fail(`unknown command "${command ?? ""}". Commands: ${Object.keys(commands).join(", ")}`);
}
commands[command]();
