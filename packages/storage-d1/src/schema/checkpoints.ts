import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { CheckpointStatus, StateSnapshot } from "@bitig/core";
import { tasks } from "./tasks";

export const checkpoints = sqliteTable(
  "checkpoints",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    status: text("status").$type<CheckpointStatus>().notNull(),
    stateSnapshot: text("state_snapshot", { mode: "json" }).$type<StateSnapshot>().notNull(),
    createdAt: integer("created_at").notNull(),
    createdBy: text("created_by"),
  },
  // One checkpoint per task step: saving a step again updates it in place.
  (table) => [uniqueIndex("checkpoints_task_step_idx").on(table.taskId, table.stepIndex)],
);

export type CheckpointRecord = typeof checkpoints.$inferSelect;
export type InsertCheckpointRecord = typeof checkpoints.$inferInsert;
