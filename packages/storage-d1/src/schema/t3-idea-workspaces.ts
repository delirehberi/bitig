import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

/** The T3 project each organisation runs conversations without a project in (#BIT-277). */
export const t3IdeaWorkspaces = sqliteTable("t3_idea_workspaces", {
  orgId: text("org_id").primaryKey(),
  hostId: text("host_id").notNull(),
  t3ProjectId: text("t3_project_id").notNull(),
  t3ProjectTitle: text("t3_project_title").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
