import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: ["./src/schema.ts", "./src/run-milestone-schema.ts"],
  out: "./migrations",
  dialect: "sqlite",
});

