import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { taskHandoffs } from "./org-role-schema";
import { projects } from "./schema";

/**
 * One row per curated handoff candidate (#BIT-237). It is written in the same batch as the memory
 * change, so a redelivered queue message cannot apply a candidate twice. Entry IDs deliberately
 * have no foreign key: deleting an entry must not make a redelivery create it again.
 */
export const memoryCurationItems = sqliteTable(
  "memory_curation_items",
  {
    handoffId: text("handoff_id")
      .notNull()
      .references(() => taskHandoffs.id, { onDelete: "cascade" }),
    itemIndex: integer("item_index").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    outcome: text("outcome").notNull(),
    entryId: text("entry_id").notNull(),
    supersededId: text("superseded_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.handoffId, table.itemIndex] })],
);

/**
 * When the project's memory last changed in a way its brief should reflect. Rows are written only
 * by the triggers on `project_memory` (see the migration), so every writer is covered.
 */
export const projectBriefState = sqliteTable("project_brief_state", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  dirtyAt: integer("dirty_at").notNull(),
});

/**
 * A project's short brief (#BIT-239) that every role-bound run prompt starts with. The brief is
 * stale when `project_brief_state.dirty_at` is later than `generated_at`. `generated_at` is the
 * clock reading taken before the memory was read, so a change made during generation stays dirty.
 * A pinned brief holds a person's edit and is not regenerated until the person unpins it.
 */
export const projectBriefs = sqliteTable("project_briefs", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  generatedAt: integer("generated_at").notNull(),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
});
