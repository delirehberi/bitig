import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Floors are the measured baseline (BIT-331), rounded down to one decimal.
// Raise them when coverage goes up; the run fails if coverage drops below them.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
  test: {
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: {
        statements: 75.9,
        branches: 71.6,
        functions: 70.2,
        lines: 77.3,
      },
    },
  },
});
