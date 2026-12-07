#!/usr/bin/env node
/**
 * Structure gate. The layering of this repository is part of its security
 * story (the protocol depends on nothing, vendors are named in one file,
 * SQL lives in repositories), so it is checked on every lint run instead of
 * being left to review.
 *
 * Rules:
 *   T1  a test file (`*.test.ts`, `*.test.tsx`, `*.spec.ts`) sits in a `__test__/` folder or in `e2e/`
 *   L1  apps/server/src keeps its layers: middleware/, controller/ and job/ (the ways in),
 *       service/, repository/, shared/, and the entry files (index.ts, jobs.ts, app.ts,
 *       env.ts) at its top
 *   L2  a controller or a middleware builds no response itself: it answers through
 *       shared/response, or refuses by throwing
 *   L3  a repository imports no code of a service, middleware, controller or job; a service
 *       none of a middleware, controller or job; a middleware none of a controller or job; a
 *       controller none of a job; a job none of a middleware or controller
 *   U1  helpers of one layer sit in its util/ and only that layer uses them; helpers the
 *       layers share sit in shared/
 *   P1  the protocol (packages/shared/src/protocol) imports nothing but its own files
 *   P2  the contract (packages/shared/src/contract) imports only zod and the protocol
 *   A1  only shared/provider/wiring.ts imports a vendor's file
 *   A2  a vendor's file imports its module's contract and nothing else of the server
 *   A3  a module's contract imports nothing of the server
 *   A4  outside shared/provider, the server imports a provider module's entry (index.ts) only
 *   S1  SQL is written only in apps/server/src/repository/
 *   S2  a `*.policy.ts` is pure: no storage, no providers, no framework, no runtime module
 *   C1  the cron expressions in wrangler.jobs.jsonc are exactly those src/job/cron.ts handles,
 *       and the app Worker (wrangler.jsonc) runs no cron and consumes no queue
 *
 * No dependencies; runs in well under a second.
 * Usage: node scripts/check-structure.mjs
 * Exit: 0 clean, 1 findings.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCAN = ["apps", "packages", "e2e", "scripts"];
const SKIP = new Set(["node_modules", "dist", ".wrangler", ".turbo", ".tmp", "coverage"]);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (/\.(?:[cm]?ts|tsx|[cm]?js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      yield join(dir, entry.name);
    }
  }
}

/** Module specifiers a file imports, statically or dynamically. */
function importsOf(text) {
  const found = [];
  const pattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (const match of text.matchAll(pattern)) found.push(match[1]);
  return found;
}

/** What a file imports for its running code: `import type` statements are left out. */
function valueImportsOf(text) {
  return importsOf(text.replace(/\bimport\s+type\s[^;]*;/g, ""));
}

/** Source text without comments, so a rule never fires on documentation. */
function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const files = [];
for (const root of SCAN) {
  for (const file of walk(join(ROOT, root))) {
    const path = relative(ROOT, file).split(sep).join("/");
    const text = readFileSync(file, "utf8");
    files.push({
      path,
      text,
      imports: importsOf(text),
      valueImports: valueImportsOf(text),
      code: withoutComments(text),
    });
  }
}

const findings = [];
const report = (rule, path, message) => findings.push({ rule, path, message });
const isTest = (path) => /\.(?:test|spec)\.[cm]?tsx?$/.test(path);
const inTestFolder = (path) => path.includes("/__test__/");

for (const file of files) {
  const { path, imports, valueImports, code } = file;

  if (isTest(path) && !inTestFolder(path) && !path.startsWith("e2e/")) {
    report("T1", path, "test files belong in a `__test__/` folder beside the code they test");
  }

  const SERVER = "apps/server/src/";
  const inServer = path.startsWith(SERVER) && !inTestFolder(path);

  if (inServer) {
    const rest = path.slice(SERVER.length);
    const layered = /^(?:middleware|controller|job|service|repository|shared)\//.test(rest);
    const entry = /^(?:index|jobs|app|env)\.ts$/.test(rest);
    if (!layered && !entry) {
      report(
        "L1",
        path,
        "server code lives in middleware/, controller/, job/, service/, repository/ or shared/",
      );
    }
  }

  const answering =
    /^apps\/server\/src\/controller\/[^/]+\.controller\.ts$/.test(path) ||
    /^apps\/server\/src\/middleware\//.test(path);
  if (inServer && answering) {
    if (/\bc\s*\.\s*(?:json|body|text|html|newResponse)\s*\(|\bnew\s+Response\s*\(/.test(code)) {
      report(
        "L2",
        path,
        "answers go through shared/response; a refusal is thrown, never built here",
      );
    }
  }

  if (inServer) {
    const layer = /^apps\/server\/src\/(middleware|controller|job|service|repository)\//.exec(
      path,
    )?.[1];
    // Types describe data both sides share; only code dependencies count.
    for (const specifier of valueImports) {
      if (!specifier.startsWith(".")) continue;
      const reachesController = /(?:^|\/)controller(?:\/|$)|\.controller$/.test(specifier);
      const reachesMiddleware = /(?:^|\/)middleware(?:\/|$)/.test(specifier);
      const reachesJob = /(?:^|\/)job(?:\/|$)|\.consumer$/.test(specifier);
      const reachesService = /(?:^|\/)service(?:\/|$)|\.(?:service|object)$/.test(specifier);
      const reachesWayIn = reachesController || reachesMiddleware || reachesJob;
      if (layer === "repository" && (reachesWayIn || reachesService)) {
        report("L3", path, `a repository must not import "${specifier}"`);
      }
      if (layer === "service" && reachesWayIn) {
        report("L3", path, `a service must not import "${specifier}"`);
      }
      if (layer === "middleware" && (reachesController || reachesJob)) {
        report("L3", path, `a middleware must not import "${specifier}"`);
      }
      if (layer === "controller" && reachesJob) {
        report("L3", path, `a controller must not import "${specifier}"`);
      }
      if (layer === "job" && (reachesController || reachesMiddleware)) {
        report("L3", path, `a job must not import "${specifier}"`);
      }
    }
  }

  if (inServer) {
    const layer = /^apps\/server\/src\/(middleware|controller|job|service|repository)\//.exec(
      path,
    )?.[1];
    for (const specifier of imports) {
      if (!specifier.startsWith(".")) continue;
      const target = join(path, "..", specifier).split(sep).join("/");
      const owner =
        /^apps\/server\/src\/(middleware|controller|job|service|repository)\/util(?:\/|$)/.exec(
          target,
        )?.[1];
      if (owner && owner !== layer) {
        report(
          "U1",
          path,
          `${owner}/util is for the ${owner} layer only; shared helpers go in shared/`,
        );
      }
    }
  }

  if (path.startsWith("packages/shared/src/protocol/") && !inTestFolder(path)) {
    for (const specifier of imports) {
      if (!specifier.startsWith(".") || specifier.startsWith("../")) {
        report("P1", path, `the protocol must not import "${specifier}"`);
      }
    }
  }

  if (path.startsWith("packages/shared/src/contract/") && !inTestFolder(path)) {
    for (const specifier of imports) {
      const allowed =
        specifier === "zod" || specifier.startsWith("./") || specifier.startsWith("../protocol");
      if (!allowed) report("P2", path, `the contract must not import "${specifier}"`);
    }
  }

  const PROVIDER = "apps/server/src/shared/provider/";
  const vendor =
    /^apps\/server\/src\/shared\/provider\/([^/]+)\/(?!index\.ts$|contract\.ts$)[^/]+\.ts$/.exec(
      path,
    );
  const resolved = imports
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => join(path, "..", specifier).split(sep).join("/"));

  if (inServer && path !== `${PROVIDER}wiring.ts` && !vendor) {
    for (const target of resolved) {
      if (/^apps\/server\/src\/shared\/provider\/[^/]+\/(?!index$|contract$)[^/]+$/.test(target)) {
        report(
          "A1",
          path,
          `only shared/provider/wiring.ts may import a vendor's file ("${target}")`,
        );
      }
    }
  }

  if (vendor) {
    for (const target of resolved) {
      if (target !== `${PROVIDER}${vendor[1]}/contract`) {
        report("A2", path, `a vendor's file imports its module's contract only, not "${target}"`);
      }
    }
  }

  if (/^apps\/server\/src\/shared\/provider\/[^/]+\/contract\.ts$/.test(path)) {
    if (resolved.length > 0) {
      report("A3", path, `a contract imports nothing of the server, found "${resolved[0]}"`);
    }
  }

  if (inServer && !path.startsWith(PROVIDER)) {
    for (const target of resolved) {
      if (
        target.startsWith(PROVIDER) &&
        !/^apps\/server\/src\/shared\/provider\/[^/]+(?:\/index)?$/.test(target)
      ) {
        report("A4", path, `import the provider module's entry, not "${target}"`);
      }
    }
  }

  if (inServer) {
    const writesSql = /\.prepare\s*\(|\bsql\s*\.\s*exec\s*[<(]|\.exec\s*<[^>]*>\s*\(/.test(code);
    if (writesSql && !path.startsWith(`${SERVER}repository/`)) {
      report("S1", path, "SQL belongs in apps/server/src/repository/");
    }
  }

  if (/\.policy\.ts$/.test(path)) {
    for (const specifier of imports) {
      const impure =
        /^(?:hono|cloudflare:)/.test(specifier) ||
        /shared\/(?:provider|database)/.test(specifier) ||
        /(?:repository|store|service|controller|object)$/.test(specifier);
      if (impure) report("S2", path, `a policy is pure and must not import "${specifier}"`);
    }
  }
}

// C1: the scheduler and the jobs Worker's configuration must name the same cron
// expressions, and the app Worker leaves crons and queue consumers to the jobs Worker.
{
  const readConfig = (name) =>
    JSON.parse(readFileSync(join(ROOT, "apps/server", name), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const jobs = readConfig("wrangler.jobs.jsonc");
  const configured = [...(jobs.triggers?.crons ?? [])].sort();
  const scheduler = readFileSync(join(ROOT, "apps/server/src/job/cron.ts"), "utf8");
  const block = /export const CRON = \{([\s\S]*?)\} as const;/.exec(scheduler)?.[1] ?? "";
  const handled = [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  if (JSON.stringify(configured) !== JSON.stringify(handled)) {
    report(
      "C1",
      "apps/server/wrangler.jobs.jsonc",
      `cron expressions differ: configured ${JSON.stringify(configured)}, handled ${JSON.stringify(handled)}`,
    );
  }
  const app = readConfig("wrangler.jsonc");
  if ((app.triggers?.crons ?? []).length > 0 || (app.queues?.consumers ?? []).length > 0) {
    report(
      "C1",
      "apps/server/wrangler.jsonc",
      "crons and queue consumers belong to the jobs Worker (wrangler.jobs.jsonc)",
    );
  }
}

if (findings.length === 0) {
  console.log(`structure: ${files.length} files checked, no findings`);
  process.exit(0);
}
for (const finding of findings) {
  console.error(`${finding.rule}  ${finding.path}\n    ${finding.message}`);
}
console.error(`\nstructure: ${findings.length} finding(s)`);
process.exit(1);
