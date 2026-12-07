import { defineConfig } from "vitest/config";

/**
 * One Vitest run for the whole repository, split into projects:
 *
 *   packages  the shared package (contract and protocol), run under Node
 *   server    runs inside the Workers runtime (see apps/server/vitest.config.ts)
 *   web       browser-independent logic of the web app and its transfer engine, run under Node
 *   check     what the bot-check Worker adds to its page, run under Node
 *   view      what the view Worker adds to the PDF viewer's page, run under Node
 *   chat      what the chat Worker adds to the chat's page, run under Node
 *
 * Tests live in a `__test__` folder beside the code they test.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "packages",
          environment: "node",
          include: ["packages/*/src/**/__test__/**/*.test.ts"],
        },
      },
      "apps/server/vitest.config.ts",
      {
        test: {
          name: "web",
          environment: "node",
          include: ["apps/web/src/**/__test__/**/*.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "check",
          environment: "node",
          include: ["apps/check/src/**/__test__/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "view",
          environment: "node",
          include: ["apps/view/src/**/__test__/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "chat",
          environment: "node",
          include: ["apps/chat/src/**/__test__/**/*.test.ts"],
        },
      },
    ],
  },
});
