import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organisations } from "./organisations";
import { tasks } from "./tasks";
import { users } from "./users";

/** Durable per-user digest items derived from run milestones. */
export const runNotificationEmails = sqliteTable(
  "run_notification_emails",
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
    milestoneId: text("milestone_id").notNull(),
    availableAt: integer("available_at").notNull(),
    claimedAt: integer("claimed_at"),
    sentAt: integer("sent_at"),
  },
  (table) => [
    uniqueIndex("run_notification_emails_recipient_milestone_idx").on(table.userId, table.milestoneId),
    index("run_notification_emails_pending_idx").on(table.sentAt, table.availableAt),
  ],
);
