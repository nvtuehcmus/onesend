#!/usr/bin/env node
/**
 * Writes the prerendered public pages, the sitemap, robots.txt and the
 * headers file (_headers, from src/headers.ts) into dist/, from the built
 * index.html. Run by `npm run build` after the app's build and
 * the server-side build of src/prerender.tsx (into dist-ssr/); the pages and
 * what they contain are decided there. WEB_BUILD_DIR says where dist/ is, as
 * for the build (vite.config.ts).
 *
 * The site's address goes into canonical links, the sitemap and link
 * previews. It is onesend.click unless SITE_ORIGIN names another, such as
 * SITE_ORIGIN=https://send.example.org for an instance on its own domain.
 *
 * Usage: node scripts/prerender.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const DIST = resolve(WEB, process.env.WEB_BUILD_DIR ?? ".", "dist");
const origin = new URL(process.env.SITE_ORIGIN ?? "https://onesend.click").origin;

const { build } = await import(pathToFileURL(join(WEB, "dist-ssr", "prerender.js")).href);
const template = readFileSync(join(DIST, "index.html"), "utf8");
const files = build(template, origin);
for (const { file, content } of files) {
  const target = join(DIST, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
console.log(`prerendered ${files.length} files for ${origin}`);
