import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_FEEDBACK_ENTRY_OUTCOME,
  DEFAULT_ORGANISATION_ID,
  type FeedbackEntryOutcome,
  type TaskActor,
} from "@bitig/core";
import { organisations } from "./organisations";
import { projects } from "./projects";
import { tasks } from "./tasks";
import { feedbackForms } from "./feedback-forms";

export const feedbackEntries = sqliteTable(
  "feedback_entries",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    formId: text("form_id")
      .notNull()
      .references(() => feedbackForms.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .default(DEFAULT_ORGANISATION_ID)
      .references(() => organisations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    outcome: text("outcome")
      .$type<FeedbackEntryOutcome>()
      .notNull()
      .default(DEFAULT_FEEDBACK_ENTRY_OUTCOME),
    category: text("category"),
    submitterEmail: text("submitter_email"),
    submitterName: text("submitter_name"),
    pageUrl: text("page_url"),
    ipHash: text("ip_hash"),
    bodyHash: text("body_hash"),
    userAgent: text("user_agent"),
    spamScore: integer("spam_score").notNull().default(0),
    reviewedBy: text("reviewed_by").$type<TaskActor>(),
    reviewedAt: integer("reviewed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("feedback_entries_form_outcome_idx").on(table.formId, table.outcome),
    index("feedback_entries_task_id_idx").on(table.taskId),
    index("feedback_entries_duplicate_idx").on(
      table.formId,
      table.ipHash,
      table.bodyHash,
      table.createdAt,
    ),
  ],
);

export type FeedbackEntryRecord = typeof feedbackEntries.$inferSelect;
export type InsertFeedbackEntryRecord = typeof feedbackEntries.$inferInsert;
