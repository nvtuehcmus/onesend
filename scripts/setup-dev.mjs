#!/usr/bin/env node
/**
 * Prepares a checkout for local development: writes apps/server/.dev.vars with
 * freshly generated secrets when the file does not exist yet. The file is
 * git-ignored; the values never leave this machine.
 *
 * Usage: npm run setup
 */
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(new URL("../apps/server/.dev.vars", import.meta.url));

if (existsSync(target)) {
  console.log("apps/server/.dev.vars already exists; left as it is.");
} else {
  const secret = () => randomBytes(32).toString("base64");
  writeFileSync(
    target,
    [`SIGNING_KEY=${secret()}`, `IP_HASH_KEY=${secret()}`, "TURNSTILE_SECRET_KEY=", ""].join("\n"),
    { mode: 0o600 },
  );
  console.log("Wrote apps/server/.dev.vars with new local secrets.");
}
