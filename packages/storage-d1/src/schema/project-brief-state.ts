import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projects } from "./projects";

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
