// @ts-check
import js from "@eslint/js";
import importX, { createNodeResolver } from "eslint-plugin-import-x";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const appsImportRestriction = {
  group: ["**/apps/**", "@bitig/cli-local", "@bitig/web", "@bitig/worker"],
  message: "Packages must not import from apps/*; move the shared code into a package.",
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.tsbuild/**",
      "**/.wrangler/**",
      "**/worker-configuration.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "no-empty": ["error", { allowEmptyCatch: false }],
    },
  },
  {
    files: ["**/*.{js,mjs}"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 50, skipBlankLines: true, skipComments: true }],
      "max-depth": ["error", 3],
      complexity: ["error", 10],
      "max-params": ["error", 4],
    },
  },
  {
    // describe() callbacks always exceed the function limit; test files keep the file-size limit.
    files: ["**/*.{test,spec}.{ts,tsx}", "apps/*/test/**", "packages/core/src/testing/**"],
    rules: {
      "max-lines-per-function": "off",
    },
  },
  {
    // packages/core is bundled into browser, Worker and CLI builds, so it must stay environment-neutral.
    files: ["packages/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "fs", message: "packages/core must not use Node APIs; inject a port instead." },
            { name: "path", message: "packages/core must not use Node APIs; inject a port instead." },
          ],
          patterns: [
            appsImportRestriction,
            {
              group: ["node:*", "fs/*", "path/*"],
              message: "packages/core must not use Node APIs; inject a port instead.",
            },
            { group: ["@cloudflare/*"], message: "packages/core must not depend on Cloudflare runtime packages." },
            {
              group: ["@bitig/*"],
              message: "packages/core is the innermost layer and must not import other workspace packages.",
            },
          ],
        },
      ],
      "no-restricted-globals": ["error", "window", "document", "process"],
    },
  },
  {
    // Dependencies flow core <- adapters/api-client/mcp-tools <- apps: packages never import apps.
    files: ["packages/**/*.{ts,tsx}"],
    ignores: ["packages/core/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [appsImportRestriction] }],
    },
  },
  {
    // Storage adapters implement StorageProvider independently; their test files may wire adapters together.
    files: ["packages/{storage-d1,storage-markdown,api-client}/src/**/*.{ts,tsx}"],
    ignores: ["**/*.{test,spec}.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            appsImportRestriction,
            {
              group: [
                "@bitig/storage-d1",
                "@bitig/storage-markdown",
                "@bitig/api-client",
                "**/storage-d1/**",
                "**/storage-markdown/**",
                "**/api-client/**",
              ],
              message: "Storage adapters must not import each other; share behaviour through @bitig/core.",
            },
          ],
        },
      ],
    },
  },
  {
    // Scoped to workspace packages, which must stay acyclic. apps/worker/src/t3 still has
    // service <-> work-queue cycles that predate this rule; they are tracked separately.
    files: ["packages/**/*.{ts,tsx}"],
    plugins: {
      "import-x": importX,
    },
    settings: {
      "import-x/extensions": [".ts", ".tsx"],
      "import-x/resolver-next": [createNodeResolver({ extensions: [".ts", ".tsx"] })],
    },
    rules: {
      "import-x/no-cycle": "error",
    },
  },
);

