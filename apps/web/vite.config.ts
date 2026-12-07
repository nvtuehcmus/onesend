import { join } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The app, served by the API Worker on the app's origin. Two entry points:
 *
 *   index.html   the app. Its Content-Security-Policy allows scripts from this origin only.
 *   sw.js        the service worker that turns decrypted chunks into a streamed download.
 *                It must sit at the root to control the whole origin, so its name is fixed.
 *
 * The bot-check page is built apart (vite.check.config.ts) and served from an
 * origin of its own, so that nothing of it is ever served on this one.
 *
 * `vite build --ssr src/prerender.tsx --outDir dist-ssr` builds, with the same
 * settings, the module that renders the public pages to HTML at build time
 * (dist-ssr/prerender.js, run by scripts/prerender.mjs). It is never served.
 *
 * WEB_BUILD_DIR names another folder for what is served, dist/ and dist-view/:
 * the browser tests build for addresses of their own, and what is in this one
 * stays what is deployed.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // A build-time constant instead of a shared module: see src/globals.d.ts.
  define: { __DOWNLOAD_PATH__: JSON.stringify("/dl/") },
  build: {
    target: "es2022",
    outDir: join(process.env.WEB_BUILD_DIR ?? ".", "dist"),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: { main: "index.html", sw: "src/sw/sw.ts" },
      output: {
        entryFileNames: (chunk) => {
          if (chunk.name === "sw") return "sw.js";
          if (chunk.name === "prerender") return "prerender.js";
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
  server: {
    port: 5173,
    // In development the API runs under `wrangler dev` on its default port.
    proxy: { "/api": { target: "http://localhost:8787", ws: true } },
  },
});
