import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { DEFAULT_MAX_PARALLEL_CHILDREN } from "@bitig/core";
import { projects } from "./projects";

export const projectRunSettings = sqliteTable("project_run_settings", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  defaultRunLevel: text("default_run_level"),
  serialPaths: text("serial_paths", { mode: "json" }).$type<string[]>(),
  maxParallelChildren: integer("max_parallel_children")
    .notNull()
    .default(DEFAULT_MAX_PARALLEL_CHILDREN),
  updatedAt: integer("updated_at").notNull(),
});

export type ProjectRunSettingsRecord = typeof projectRunSettings.$inferSelect;
export type InsertProjectRunSettingsRecord = typeof projectRunSettings.$inferInsert;
