import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import type { AttachmentMimeType } from "@bitig/core";
import { tasks } from "./tasks";

export const attachments = sqliteTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mimeType: text("mime_type").$type<AttachmentMimeType>().notNull(),
    size: integer("size").notNull(),
    createdAt: integer("created_at").notNull(),
    createdBy: text("created_by"),
  },
  (table) => [index("attachments_task_id_idx").on(table.taskId)],
);

export type AttachmentRecord = typeof attachments.$inferSelect;
export type InsertAttachmentRecord = typeof attachments.$inferInsert;
