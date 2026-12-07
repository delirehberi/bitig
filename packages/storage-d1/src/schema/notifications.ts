import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { NotificationKind } from "@bitig/core";
import { organisations } from "./organisations";
import { tasks } from "./tasks";
import { users } from "./users";

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NotificationKind>().notNull(),
    body: text("body").notNull(),
    /** Set while a repeated report of the same condition must not notify again. */
    dedupeKey: text("dedupe_key"),
    createdAt: integer("created_at").notNull(),
    readAt: integer("read_at"),
  },
  (table) => [
    index("notifications_recipient_idx").on(table.userId, table.orgId, table.id),
    uniqueIndex("notifications_dedupe_unique").on(table.taskId, table.userId, table.dedupeKey),
    index("notifications_created_at_idx").on(table.createdAt),
  ],
);
