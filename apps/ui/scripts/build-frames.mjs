#!/usr/bin/env node
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

import { FRAMES } from "../src/bootstrap/frames.mjs";

const UI = fileURLToPath(new URL("..", import.meta.url));
const DIST = resolve(UI, process.env.WEB_BUILD_DIR ?? ".", "dist-frames");

const PDFJS = fileURLToPath(new URL(".", import.meta.resolve("pdfjs-dist/package.json")));
const { version } = JSON.parse(readFileSync(join(PDFJS, "package.json"), "utf8"));

const PDF_FILES = `assets/pdfjs-${version}/`;

const PDF_FOLDERS = ["cmaps", "standard_fonts", "iccs", "wasm"];

const pdfFiles = {
  name: "onesend-pdf-files",
  generateBundle() {
    const emit = (name) => {
      this.emitFile({
        type: "asset",
        fileName: `${PDF_FILES}${name}`,
        source: readFileSync(join(PDFJS, name)),
      });
    };
    for (const folder of PDF_FOLDERS) {
      for (const name of readdirSync(join(PDFJS, folder))) {
        if (!/quickjs/i.test(name)) emit(`${folder}/${name}`);
      }
    }
    emit("LICENSE");
  },
};

async function buildFrame(frame, options) {
  await build({
    ...options,
    configFile: false,
    root: join(UI, FRAMES[frame]),
    publicDir: false,
    build: {
      target: "es2022",
      outDir: join(DIST, frame),
      emptyOutDir: true,
      sourcemap: true,
      chunkSizeWarningLimit: 1500,
    },
  });
}

await buildFrame("chat", {});
await buildFrame("bot-check", { plugins: [tailwindcss()] });
await buildFrame("pdf-viewer", {
  plugins: [pdfFiles],
  define: { __PDF_FILES__: JSON.stringify(`/${PDF_FILES}`) },
});
