import { defineConfig } from "vitest/config";

// Floors are the measured baseline (BIT-331), rounded down to one decimal.
// Raise them when coverage goes up; the run fails if coverage drops below them.
export default defineConfig({
  test: {
    coverage: {
      enabled: true,
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: {
        statements: 91.1,
        branches: 76.8,
        functions: 94.5,
        lines: 93.5,
      },
    },
  },
});
