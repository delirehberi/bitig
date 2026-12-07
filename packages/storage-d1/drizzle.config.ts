import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: [
    "./src/schema/index.ts",
    "./src/run-milestone-schema.ts",
    "./src/approval-gate-schema.ts",
    "./src/org-role-schema.ts",
    "./src/project-memory-schema.ts",
    "./src/memory-curation-schema.ts",
    "./src/run-outcome-schema.ts",
  ],
  out: "./migrations",
  dialect: "sqlite",
});
