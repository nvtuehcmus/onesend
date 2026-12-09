#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCAN = ["apps", "e2e", "scripts"];
const SKIP = /^(?:node_modules|dist|dist-.*|\.wrangler|\.turbo|\.tmp|coverage)$/;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.test(entry.name)) yield* walk(join(dir, entry.name));
    } else if (/\.(?:[cm]?ts|tsx|[cm]?js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      yield join(dir, entry.name);
    }
  }
}

function importsOf(text) {
  const found = [];
  const pattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  for (const match of text.matchAll(pattern)) found.push(match[1]);
  return found;
}

function valueImportsOf(text) {
  return importsOf(text.replace(/\bimport\s+type\s[^;]*;/g, ""));
}

function targetsOf(path, specifiers) {
  return specifiers
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => join(path, "..", specifier).split(sep).join("/"))
    .map((target) => target.replace(/(?:\/index)?(?:\.tsx?)?$/, ""));
}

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
      imports: importsOf(text),
      targets: targetsOf(path, importsOf(text)),
      valueTargets: targetsOf(path, valueImportsOf(text)),
      code: withoutComments(text),
    });
  }
}

const findings = [];
const report = (rule, path, message) => findings.push({ rule, path, message });

const FOLDERS = ["config", "modules", "shared", "features", "bootstrap"];

function placeOf(path) {
  const match = /^(apps\/(?:server|ui)\/src)\/([^/]+)/.exec(path);
  if (!match) return null;
  return { src: match[1], folder: match[2] };
}

function moduleOf(path) {
  return /^apps\/[^/]+\/src\/modules\/[^/]+/.exec(path)?.[0] ?? null;
}

function pluginOf(path) {
  return /^apps\/[^/]+\/src\/modules\/[^/]+\/plugins\/[^/]+/.exec(path)?.[0] ?? null;
}

function inFramedPage(path) {
  const plugin = pluginOf(path);
  return plugin !== null && existsSync(join(ROOT, plugin, "index.html"));
}

const isOpen = (path) => /^apps\/server\/src\/shared\/(?:contract|protocol)(?:\/|$)/.test(path);

function checkPlace(path) {
  const { src, folder } = placeOf(path);
  const worker = path === "apps/server/src/index.ts" || path === "apps/server/src/jobs.ts";
  if (!worker && !FOLDERS.includes(folder)) {
    report("L1", path, `code sits in one of ${src}/{${FOLDERS.join(",")}}/`);
  }
}

function checkDirection({ path, targets }) {
  const from = FOLDERS.indexOf(placeOf(path).folder);
  if (from === -1) return;
  for (const target of targets) {
    const to = FOLDERS.indexOf(placeOf(target)?.folder);
    if (to <= from || isOpen(target)) continue;
    if (/\.module\.ts$/.test(path) && /\/src\/bootstrap\/plugins$/.test(target)) continue;
    if (inFramedPage(path) && FOLDERS[to] === "shared") continue;
    report("L2", path, `${FOLDERS[from]}/ must not import "${target}" of ${FOLDERS[to]}/`);
  }
}

function checkFeatureHelpers({ path, targets }) {
  for (const target of targets) {
    const owner = /^(apps\/[^/]+\/src\/features\/[^/]+\/)util\//.exec(target)?.[1];
    if (owner && !path.startsWith(owner)) {
      report("U1", path, `"${target}" is for its own feature; shared helpers go in shared/`);
    }
  }
}

function openToPlugin(path, target) {
  if (isOpen(target)) return true;
  const own = moduleOf(path);
  if (target.startsWith(`${own}/ports/`)) return true;
  if (target.startsWith(`${own}/`) && /\.(?:types|errors)$/.test(target)) return true;
  return inFramedPage(path) && placeOf(target)?.folder === "shared";
}

function checkModules({ path, targets }) {
  const own = moduleOf(path);
  const plugin = pluginOf(path);
  for (const target of targets) {
    const reached = pluginOf(target);
    if (reached && reached !== plugin && !/\/src\/bootstrap\/plugins\.ts$/.test(path)) {
      report("A1", path, `only bootstrap/plugins.ts imports a plugin ("${target}")`);
    } else if (plugin && reached !== plugin && !openToPlugin(path, target)) {
      report("A2", path, `a plugin must not import "${target}"`);
    }
    if (path.startsWith(`${own}/ports/`) && /\/modules\/[^/]+\/(?:core|plugins)\//.test(target)) {
      report("A3", path, `ports import nothing of the core or of a plugin ("${target}")`);
    }
    const other = moduleOf(target);
    if (other && other !== own && target !== other && !reached) {
      report("A4", path, `import the module's entry, not "${target}"`);
    }
  }
}

function checkModuleShapes(src) {
  for (const name of readdirSync(join(ROOT, src, "modules"))) {
    const module = `${src}/modules/${name}`;
    const parts = readdirSync(join(ROOT, module));
    if (!parts.includes("index.ts")) report("A5", module, "a module has an entry, index.ts");
    const known = new Set(["index.ts", "core", "ports", "plugins", "migrations", "__test__"]);
    for (const part of ["module", "types", "errors"]) known.add(`${name}.${part}.ts`);
    for (const part of parts) {
      if (!known.has(part)) report("A5", `${module}/${part}`, "not a part a module has");
    }
  }
}

const SERVER = "apps/server/src/";

function layerOf(path) {
  if (path.startsWith(`${SERVER}shared/middleware/`)) return "middleware";
  const kind = /\.([a-z]+)(?:\.ts)?$/.exec(path)?.[1];
  if (kind === "repository" || kind === "store") return "repository";
  if (kind === "service" || kind === "object" || kind === "streams") return "service";
  if (kind === "controller" || kind === "consumer") return kind;
  return null;
}

const BARRED = {
  repository: ["service", "middleware", "controller", "consumer"],
  service: ["middleware", "controller", "consumer"],
  controller: ["consumer"],
  consumer: ["middleware", "controller"],
};

function checkLayers({ path, valueTargets }) {
  const layer = layerOf(path);
  for (const target of valueTargets) {
    if (BARRED[layer]?.includes(layerOf(target))) {
      report("L3", path, `a ${layer} must not import "${target}"`);
    }
  }
}

function checkAnswers({ path, code }) {
  const layer = layerOf(path);
  if (layer !== "controller" && layer !== "middleware") return;
  if (/\bc\s*\.\s*(?:json|body|text|html|newResponse)\s*\(|\bnew\s+Response\s*\(/.test(code)) {
    report("L4", path, "answers go through shared/response; a refusal is thrown, never built here");
  }
}

function checkShared({ path, imports }) {
  if (path.startsWith(`${SERVER}shared/protocol/`)) {
    for (const specifier of imports) {
      if (specifier.startsWith("./")) continue;
      report("P1", path, `the protocol must not import "${specifier}"`);
    }
  }
  if (path.startsWith(`${SERVER}shared/contract/`)) {
    for (const specifier of imports) {
      if (specifier === "zod" || /^(?:\.\/|\.\.\/protocol)/.test(specifier)) continue;
      report("P2", path, `the contract must not import "${specifier}"`);
    }
  }
}

function checkStorage({ path, imports, code }) {
  const writesSql = /\.prepare\s*\(|\bsql\s*\.\s*exec\s*[<(]|\.exec\s*<[^>]*>\s*\(/.test(code);
  if (writesSql && layerOf(path) !== "repository") {
    report("S1", path, "SQL belongs in a *.repository.ts or a *.store.ts");
  }
  if (!path.endsWith(".rules.ts")) return;
  for (const specifier of imports) {
    const impure =
      /^(?:hono|cloudflare:)/.test(specifier) ||
      /\/modules\//.test(specifier) ||
      /(?:repository|store|service|controller|object)$/.test(specifier);
    if (impure) report("S2", path, `rules are pure and must not import "${specifier}"`);
  }
}

function checkCrons() {
  const readConfig = (name) =>
    JSON.parse(readFileSync(join(ROOT, "apps/server", name), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const jobs = readConfig("wrangler.jobs.jsonc");
  const configured = [...(jobs.triggers?.crons ?? [])].sort();
  const scheduler = readFileSync(join(ROOT, SERVER, "bootstrap/cron.ts"), "utf8");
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

for (const file of files) {
  const { path } = file;
  const inTestFolder = path.includes("/__test__/");
  if (/\.(?:test|spec)\.[cm]?tsx?$/.test(path) && !inTestFolder && !path.startsWith("e2e/")) {
    report("T1", path, "test files belong in a `__test__/` folder beside the code they test");
  }
  if (placeOf(path) === null || inTestFolder) continue;

  checkPlace(path);
  checkDirection(file);
  checkFeatureHelpers(file);
  checkModules(file);
  if (!path.startsWith(SERVER)) continue;

  checkLayers(file);
  checkAnswers(file);
  checkShared(file);
  checkStorage(file);
}
checkModuleShapes("apps/server/src");
checkModuleShapes("apps/ui/src");
checkCrons();

if (findings.length === 0) {
  console.log(`structure: ${files.length} files checked, no findings`);
  process.exit(0);
}
for (const finding of findings) {
  console.error(`${finding.rule}  ${finding.path}\n    ${finding.message}`);
}
console.error(`\nstructure: ${findings.length} finding(s)`);
process.exit(1);
