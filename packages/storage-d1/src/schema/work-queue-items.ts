import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { WorkQueueEntryState } from "@bitig/core";
import { tasks } from "./tasks";
import { workQueues } from "./work-queues";

export const workQueueItems = sqliteTable(
  "work_queue_items",
  {
    id: text("id").primaryKey(),
    queueId: text("queue_id")
      .notNull()
      .references(() => workQueues.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    lane: text("lane").notNull(),
    state: text("state").$type<WorkQueueEntryState>().notNull().default("waiting"),
    waitingReason: text("waiting_reason"),
    resolvedSelection: text("resolved_selection"),
    umbrellaTaskId: text("umbrella_task_id"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("work_queue_items_queue_position_idx").on(table.queueId, table.position),
    index("work_queue_items_task_id_idx").on(table.taskId),
    // Mirrors ACTIVE_WORK_QUEUE_ENTRY_STATES in @bitig/core: one active entry per task.
    uniqueIndex("work_queue_items_one_active_per_task_idx")
      .on(table.taskId)
      .where(sql`${table.state} IN ('waiting', 'ready', 'running', 'merged')`),
  ],
);

export type WorkQueueItemRecord = typeof workQueueItems.$inferSelect;
