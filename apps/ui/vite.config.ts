import { join } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __DOWNLOAD_PATH__: JSON.stringify("/dl/") },
  build: {
    target: "es2022",
    outDir: join(process.env.WEB_BUILD_DIR ?? ".", "dist"),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: { main: "index.html", sw: "src/modules/download/plugins/service-worker/sw.ts" },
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
    proxy: { "/api": { target: "http://localhost:8787", ws: true } },
  },
});
