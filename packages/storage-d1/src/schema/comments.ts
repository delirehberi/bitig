import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import type { CommentAuthorType } from "@bitig/core";
import { tasks } from "./tasks";

export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorType: text("author_type").$type<CommentAuthorType>().notNull(),
    author: text("author"),
    authorId: text("author_id"),
    authorAvatarUrl: text("author_avatar_url"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("comments_task_id_idx").on(table.taskId)],
);

export type CommentRecord = typeof comments.$inferSelect;
export type InsertCommentRecord = typeof comments.$inferInsert;
