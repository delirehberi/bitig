import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { projects } from "./projects";

/** Decisions distilled from a conversation, injected into new planning conversations (#BIT-276). */
export const projectDecisionNotes = sqliteTable(
  "project_decision_notes",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** The conversation the decisions were distilled from; kept after the conversation is deleted. */
    sourceThreadId: text("source_thread_id").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("project_decision_notes_project_id_idx").on(table.projectId, table.createdAt)],
);

export type DecisionNoteRecord = typeof projectDecisionNotes.$inferSelect;
