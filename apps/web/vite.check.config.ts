import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/**
 * The bot-check page alone, for the check Worker (apps/check), which serves
 * it from an origin of its own. Nothing of the app is in this build: no
 * service worker, no public files, no API client.
 */
export default defineConfig({
  plugins: [tailwindcss()],
  publicDir: false,
  build: {
    target: "es2022",
    outDir: "dist-check",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: { check: "check.html" },
      output: { entryFileNames: "assets/[name]-[hash].js" },
    },
  },
});
