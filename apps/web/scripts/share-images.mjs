#!/usr/bin/env node
/**
 * Draws the pictures a shared link shows, 1200×630: the app's airmail sheet
 * with its name, a heading and a session code. public/og-vi.png and og-en.png
 * are the start page's (and the policies'); public/og/<guide>-<language>.png
 * carry each guide's heading, read from its file. Run it again after changing
 * the words below, a guide's heading or the look. The prerendered pages point
 * to them (imageOf in src/prerender.tsx).
 *
 * Usage: node apps/web/scripts/share-images.mjs
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const MODULES = join(WEB, "../../node_modules");

/** The words, as the start page says them (home.title in src/lib/i18n.ts). */
const TEXT = {
  vi: {
    title: "Gửi file giữa các máy bằng mã 8 số",
    label: "Mã phiên",
    note: ["Mã hoá ngay trong trình duyệt", "Miễn phí, không cần tài khoản"],
    guide: ["Hướng dẫn", "onesend.click"],
  },
  en: {
    title: "Send files between devices with an 8-digit code",
    label: "Session code",
    note: ["Encrypted in the browser", "Free, no account"],
    guide: ["Guide", "onesend.click"],
  },
};

const GUIDES = join(WEB, "src/features/guide/content");

/** Each guide of a language, with its heading: the first `# ` line of its file. */
function guidesOf(locale) {
  return readdirSync(join(GUIDES, locale))
    .filter((file) => file.endsWith(".md"))
    .map((file) => {
      const heading = /^# (.+)$/m.exec(readFileSync(join(GUIDES, locale, file), "utf8"));
      if (!heading) throw new Error(`${locale}/${file} has no heading`);
      return { name: file.slice(0, -".md".length), heading: heading[1].trim() };
    });
}

function escape(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function font(path) {
  return `data:font/woff2;base64,${readFileSync(join(MODULES, path)).toString("base64")}`;
}

const ARCHIVO = "@fontsource-variable/archivo/files/archivo";
const FACES = `
@font-face { font-family: Archivo; font-weight: 100 900; font-stretch: 62% 125%; src: url(${font(`${ARCHIVO}-latin-wdth-normal.woff2`)}); unicode-range: U+0000-00FF, U+2000-206F; }
@font-face { font-family: Archivo; font-weight: 100 900; font-stretch: 62% 125%; src: url(${font(`${ARCHIVO}-latin-ext-wdth-normal.woff2`)}); unicode-range: U+0100-02BA, U+1E00-1E9F, U+1EF2-1EFF; }
@font-face { font-family: Archivo; font-weight: 100 900; font-stretch: 62% 125%; src: url(${font(`${ARCHIVO}-vietnamese-wdth-normal.woff2`)}); unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9; }
@font-face { font-family: Plex; font-weight: 600; src: url(${font("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2")}); }`;

/** The colours of src/styles.css, light theme. */
const STYLE = `
:root { --desk: #1b2a4a; --line: rgb(255 255 255 / 0.05); --paper: #faf8f2; --ink: #141b2e; --ink-2: #47506a; --ink-3: #626b88; --red: #cf3a2e; --blue: #2a4b9b; }
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; }
body { position: relative; font-family: Archivo, sans-serif; -webkit-font-smoothing: antialiased;
  background-color: var(--desk);
  background-image: repeating-linear-gradient(45deg, var(--line) 0 1px, transparent 1px 9px), repeating-linear-gradient(-45deg, var(--line) 0 1px, transparent 1px 9px); }
.sheet { position: absolute; left: 64px; top: 58px; width: 1072px; height: 514px; padding: 52px 64px 0; color: var(--ink);
  border: 16px solid transparent;
  background: linear-gradient(var(--paper), var(--paper)) padding-box, repeating-linear-gradient(-45deg, var(--red) 0 19px, var(--paper) 19px 36px, var(--blue) 36px 55px, var(--paper) 55px 72px) border-box;
  box-shadow: 0 2px 0 rgb(0 0 0 / 0.3), 0 40px 60px -30px rgb(0 0 0 / 0.7); }
.brand { display: flex; align-items: center; gap: 18px; }
.brand svg { width: 76px; height: 76px; }
.brand span { font-size: 64px; font-weight: 800; letter-spacing: -0.035em; line-height: 1; }
h1 { margin-top: 40px; max-width: 860px; font-size: 56px; font-weight: 800; font-stretch: 94%; letter-spacing: -0.02em; line-height: 1.14; text-wrap: balance; }
h1.guide { max-width: none; font-size: 50px; }
.row { position: absolute; left: 64px; right: 64px; bottom: 50px; display: flex; align-items: flex-end; justify-content: space-between; gap: 40px; }
.label { font-stretch: 80%; font-weight: 650; font-size: 19px; letter-spacing: 0.085em; text-transform: uppercase; color: var(--ink-3); }
.code { margin-top: 10px; padding-bottom: 12px; border-bottom: 3px solid var(--ink); font-family: Plex, monospace; font-weight: 600; font-size: 58px; line-height: 1; letter-spacing: 0.04em; word-spacing: -0.2em; }
.note { font-size: 24px; line-height: 1.35; color: var(--ink-2); text-align: right; white-space: nowrap; }`;

/** A picture's page: the heading, and the note at its foot (lines). `kind` is the heading's class. */
function page(locale, { title, note, kind = "" }) {
  const { label } = TEXT[locale];
  const stamp = readFileSync(join(WEB, "public/favicon.svg"), "utf8");
  return `<!doctype html><html lang="${locale}"><head><style>${FACES}${STYLE}</style></head><body>
<div class="sheet">
  <div class="brand">${stamp}<span>onesend</span></div>
  <h1 class="${kind}">${escape(title)}</h1>
  <div class="row">
    <div><div class="label">${label}</div><div class="code">1234 5678</div></div>
    <p class="note">${note.map(escape).join("<br>")}</p>
  </div>
</div></body></html>`;
}

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });

async function draw(html, path) {
  await tab.setContent(html);
  await tab.evaluate("document.fonts.ready");
  // A heading that runs into the foot would be cut off in a preview: shorten it instead.
  const overlap = await tab.evaluate(
    "document.querySelector('h1').getBoundingClientRect().bottom > document.querySelector('.row').getBoundingClientRect().top - 12",
  );
  if (overlap) throw new Error(`the heading of ${path} is too long for the picture`);
  await tab.screenshot({ path, type: "png" });
  console.log(`wrote ${path}`);
}

mkdirSync(join(WEB, "public/og"), { recursive: true });
for (const locale of Object.keys(TEXT)) {
  const { title, note, guide } = TEXT[locale];
  await draw(page(locale, { title, note }), join(WEB, `public/og-${locale}.png`));
  for (const { name, heading } of guidesOf(locale)) {
    const html = page(locale, { title: heading, note: guide, kind: "guide" });
    await draw(html, join(WEB, `public/og/${name}-${locale}.png`));
  }
}
await browser.close();
