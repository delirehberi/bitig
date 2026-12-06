import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_FEEDBACK_ENABLED,
  DEFAULT_FEEDBACK_THANK_YOU_TEXT,
  DEFAULT_FEEDBACK_TURNSTILE,
  DEFAULT_ORGANISATION_ID,
  type FeedbackFields,
  type TaskActor,
  type TaskPriority,
} from "@bitig/core";
import { organisations } from "./organisations";
import { projects } from "./projects";

export const feedbackForms = sqliteTable(
  "feedback_forms",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .default(DEFAULT_ORGANISATION_ID)
      .references(() => organisations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    publicId: text("public_id").notNull(),
    name: text("name").notNull(),
    title: text("title").notNull(),
    intro: text("intro").notNull().default(DEFAULT_DESCRIPTION),
    enabled: integer("enabled", { mode: "boolean" })
      .notNull()
      .default(DEFAULT_FEEDBACK_ENABLED),
    fields: text("fields", { mode: "json" }).$type<FeedbackFields>().notNull(),
    allowedOrigins: text("allowed_origins", { mode: "json" }).$type<string[]>().notNull(),
    turnstile: integer("turnstile", { mode: "boolean" })
      .notNull()
      .default(DEFAULT_FEEDBACK_TURNSTILE),
    defaultLabels: text("default_labels", { mode: "json" }).$type<string[]>(),
    defaultPriority: text("default_priority").$type<TaskPriority>(),
    thankYouText: text("thank_you_text")
      .notNull()
      .default(DEFAULT_FEEDBACK_THANK_YOU_TEXT),
    accentColor: text("accent_color"),
    bannedWords: text("banned_words", { mode: "json" }).$type<string[]>(),
    submissionCount: integer("submission_count").notNull().default(0),
    lastSubmittedAt: integer("last_submitted_at"),
    createdBy: text("created_by").$type<TaskActor>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("feedback_forms_public_id_unique").on(table.publicId),
    index("feedback_forms_org_id_idx").on(table.orgId),
    index("feedback_forms_project_id_idx").on(table.projectId),
  ],
);

export type FeedbackFormRecord = typeof feedbackForms.$inferSelect;
export type InsertFeedbackFormRecord = typeof feedbackForms.$inferInsert;
