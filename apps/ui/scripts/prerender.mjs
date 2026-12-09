#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const DIST = resolve(WEB, process.env.WEB_BUILD_DIR ?? ".", "dist");
const origin = new URL(process.env.SITE_ORIGIN ?? "https://onesend.click").origin;

const { build } = await import(pathToFileURL(join(WEB, "dist-ssr", "prerender.js")).href);
const template = readFileSync(join(DIST, "index.html"), "utf8");
const files = await build(template, origin);
for (const { file, content } of files) {
  const target = join(DIST, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
console.log(`prerendered ${files.length} files for ${origin}`);
