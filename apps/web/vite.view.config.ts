import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";
import { defineConfig } from "vite";

/** pdf.js as it is installed: version, and the files it reads when a PDF needs them. */
const PDFJS = fileURLToPath(new URL(".", import.meta.resolve("pdfjs-dist/package.json")));
const { version } = JSON.parse(readFileSync(join(PDFJS, "package.json"), "utf8")) as {
  version: string;
};

/** Under the version's name, since the browser keeps them for good. */
const FILES = `assets/pdfjs-${version}/`;

/**
 * Character maps of Asian fonts, the standard fonts, a colour profile and the
 * decoders of picture formats no browser reads. Not the engine that runs a
 * PDF's own script: the viewer runs none.
 */
const FOLDERS = ["cmaps", "standard_fonts", "iccs", "wasm"];

function pdfFiles(): Plugin {
  return {
    name: "onesend-pdf-files",
    generateBundle() {
      const emit = (name: string) => {
        this.emitFile({
          type: "asset",
          fileName: `${FILES}${name}`,
          source: readFileSync(join(PDFJS, name)),
        });
      };
      for (const folder of FOLDERS) {
        for (const name of readdirSync(join(PDFJS, folder))) {
          if (!/quickjs/i.test(name)) emit(`${folder}/${name}`);
        }
      }
      // Its terms go with it. The folders hold those of the fonts and the decoders.
      emit("LICENSE");
    },
  };
}

/**
 * The PDF viewer's page alone, for the view Worker (apps/view), which serves
 * it from an origin of its own. Nothing of the app is in this build: no
 * service worker, no public files, no API client.
 */
export default defineConfig({
  plugins: [pdfFiles()],
  publicDir: false,
  define: { __PDF_FILES__: JSON.stringify(`/${FILES}`) },
  build: {
    target: "es2022",
    outDir: join(process.env.WEB_BUILD_DIR ?? ".", "dist-view"),
    emptyOutDir: true,
    sourcemap: true,
    // pdf.js is large, and fetched only when somebody opens a PDF.
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { view: "view.html" },
      output: { entryFileNames: "assets/[name]-[hash].js" },
    },
  },
});
