import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { AgentRunChildState } from "@bitig/core";
import { tasks } from "./tasks";

export const agentRunChildren = sqliteTable(
  "agent_run_children",
  {
    parentTaskId: text("parent_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    childTaskId: text("child_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    state: text("state").$type<AgentRunChildState>().notNull(),
    branch: text("branch"),
    headSha: text("head_sha"),
    mergedAt: integer("merged_at"),
    mergedSha: text("merged_sha"),
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
  },
  (table) => [
    uniqueIndex("agent_run_children_parent_child_unique").on(
      table.parentTaskId,
      table.childTaskId,
    ),
    index("agent_run_children_parent_task_id_idx").on(table.parentTaskId),
    index("agent_run_children_child_task_id_idx").on(table.childTaskId),
  ],
);

export type AgentRunChildRecord = typeof agentRunChildren.$inferSelect;
export type InsertAgentRunChildRecord = typeof agentRunChildren.$inferInsert;
