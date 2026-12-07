import { defineConfig } from "vite";

/**
 * The chat's page alone, for the chat Worker (apps/chat), which serves it from
 * an origin of its own. Nothing of the app is in this build: no service
 * worker, no public files, no API client.
 */
export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    outDir: "dist-chat",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: { chat: "chat.html" },
      output: { entryFileNames: "assets/[name]-[hash].js" },
    },
  },
});
