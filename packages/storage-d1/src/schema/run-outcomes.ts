import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { RunEndState } from "@bitig/core";
import { tasks } from "./tasks";
import { organisations } from "./organisations";

/**
 * One row per role-assigned agent run, kept after the run ends or the task relaunches (#BIT-241).
 * `bounce_reason` is set when a review handed the run's work back; `elapsed_ms` is NULL when T3 did
 * not report timing.
 */
export const runOutcomes = sqliteTable(
  "run_outcomes",
  {
    runId: text("run_id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    roleId: text("role_id").notNull(),
    roleTemplateVersion: integer("role_template_version"),
    /** Task labels when the run ended, so the task type stays fixed after later label edits. */
    labels: text("labels", { mode: "json" }).$type<string[]>().notNull(),
    outcome: text("outcome").$type<RunEndState>().notNull(),
    elapsedMs: integer("elapsed_ms"),
    bounceReason: text("bounce_reason"),
    endedAt: integer("ended_at").notNull(),
  },
  (table) => [index("run_outcomes_org_role_version_idx").on(table.orgId, table.roleId, table.roleTemplateVersion)],
);
