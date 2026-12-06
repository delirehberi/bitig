import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { projects } from "./projects";

export const t3ProjectMappings = sqliteTable(
  "t3_project_mappings",
  {
    projectId: text("project_id")
      .primaryKey()
      .references(() => projects.id, { onDelete: "cascade" }),
    hostId: text("host_id"),
    t3ProjectId: text("t3_project_id").notNull(),
    t3ProjectTitle: text("t3_project_title").notNull(),
    workspaceRoot: text("workspace_root"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("t3_project_mappings_host_id_idx").on(table.hostId)],
);

export type T3ProjectMappingRecord = typeof t3ProjectMappings.$inferSelect;
export type InsertT3ProjectMappingRecord = typeof t3ProjectMappings.$inferInsert;
