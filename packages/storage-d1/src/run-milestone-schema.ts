import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { RunMilestoneDetail } from "@bitig/core";
import { tasks } from "./schema";

/** The few events of an agent run kept for the task timeline (#BIT-285). */
export const runMilestones = sqliteTable(
  "run_milestones",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** Not a foreign key: a relaunch replaces the task's `agent_runs` row and its milestones stay. */
    runId: text("run_id").notNull(),
    key: text("key").notNull(),
    detail: text("detail", { mode: "json" }).$type<RunMilestoneDetail>().notNull(),
    runStartedAt: integer("run_started_at").notNull(),
    runModel: text("run_model"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("run_milestones_run_key_idx").on(table.runId, table.key),
    index("run_milestones_task_id_idx").on(table.taskId),
  ],
);
