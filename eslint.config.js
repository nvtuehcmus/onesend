import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-check/**",
      "**/dist-view/**",
      "**/dist-chat/**",
      "**/dist-ssr/**",
      "**/.wrangler/**",
      "**/.turbo/**",
      "**/worker-configuration.d.ts",
      "playwright-report/**",
      "test-results/**",
      "e2e/.tmp/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["apps/*/*.config.ts"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      // A promise that is neither awaited nor handed to waitUntil() can be
      // dropped by the Workers runtime before it finishes.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // Application code logs through its structured logger.
      "no-console": "error",
      // The owner's rule: no `a ? b : c`. Branches are written as if/else.
      "no-ternary": "error",
    },
  },
  {
    // The structured logger is the one place that writes to the console.
    files: [
      "scripts/**",
      "apps/*/scripts/**",
      "**/*.config.{js,ts,mjs}",
      "e2e/**",
      "apps/server/src/shared/log/index.ts",
    ],
    rules: { "no-console": "off" },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    // Ambient declaration files cannot use import statements without turning into modules.
    files: ["**/*.d.ts"],
    rules: { "@typescript-eslint/consistent-type-imports": "off" },
  },
  {
    // Plain Node scripts: tell the linter which globals Node provides.
    files: ["scripts/**/*.mjs", "apps/*/scripts/**/*.mjs"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly", URL: "readonly" },
    },
  },
  {
    // The web app's one plain script, run by the browser before the app (apps/web/public/boot.js).
    files: ["apps/web/public/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { document: "readonly", location: "readonly", localStorage: "readonly" },
    },
  },
  {
    files: ["**/*.{js,mjs}"],
    ...tseslint.configs.disableTypeChecked,
  },
);
