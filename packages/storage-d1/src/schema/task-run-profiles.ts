import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import type { RunProfileSource, T3ModelSelectionOption } from "@bitig/core";
import { tasks } from "./tasks";

export const taskRunProfiles = sqliteTable("task_run_profiles", {
  taskId: text("task_id")
    .primaryKey()
    .references(() => tasks.id, { onDelete: "cascade" }),
  levelKey: text("level_key"),
  providerInstanceId: text("provider_instance_id"),
  model: text("model"),
  options: text("options", { mode: "json" }).$type<T3ModelSelectionOption[]>(),
  touches: text("touches", { mode: "json" }).$type<string[]>(),
  parallelSafe: integer("parallel_safe", { mode: "boolean" }),
  source: text("source").$type<RunProfileSource>().notNull(),
  reason: text("reason"),
  confidence: real("confidence"),
  updatedBy: text("updated_by"),
  updatedAt: integer("updated_at").notNull(),
});

export type TaskRunProfileRecord = typeof taskRunProfiles.$inferSelect;
export type InsertTaskRunProfileRecord = typeof taskRunProfiles.$inferInsert;
