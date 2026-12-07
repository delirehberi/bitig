import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projects } from "./projects";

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
