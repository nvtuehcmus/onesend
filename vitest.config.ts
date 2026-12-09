import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      "apps/server/vitest.config.ts",
      {
        test: {
          name: "shared",
          environment: "node",
          include: ["apps/server/src/shared/{contract,protocol}/__test__/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "ui",
          environment: "node",
          include: ["apps/ui/src/**/__test__/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
});
