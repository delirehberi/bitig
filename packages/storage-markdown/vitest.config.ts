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
        statements: 92.0,
        branches: 74.0,
        functions: 98.7,
        lines: 95.0,
      },
    },
  },
});
