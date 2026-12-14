import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { WorkStallCode, WorkStallSubject } from "@bitig/core";
import { organisations } from "./organisations";
import { tasks } from "./tasks";
import { workQueues } from "./work-queues";

/** One row per stall (#BIT-456). A subject that stalls again after it moved gets a new row. */
export const workStalls = sqliteTable(
  "work_stalls",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    subject: text("subject").$type<WorkStallSubject>().notNull(),
    subjectId: text("subject_id").notNull(),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    queueId: text("queue_id").references(() => workQueues.id, { onDelete: "cascade" }),
    queueEntryId: text("queue_entry_id"),
    code: text("code").$type<WorkStallCode>().notNull(),
    reason: text("reason").notNull(),
    since: integer("since").notNull(),
    detectedAt: integer("detected_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    clearedAt: integer("cleared_at"),
  },
  (table) => [
    uniqueIndex("work_stalls_one_open_per_subject_idx")
      .on(table.subject, table.subjectId)
      .where(sql`${table.clearedAt} IS NULL`),
    index("work_stalls_org_cleared_idx").on(table.orgId, table.clearedAt),
  ],
);

export type WorkStallRecord = typeof workStalls.$inferSelect;
