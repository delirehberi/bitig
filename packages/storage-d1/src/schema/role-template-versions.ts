import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { RoleTemplateContent } from "@bitig/core";
import { roleTemplates } from "./role-templates";

export const roleTemplateVersions = sqliteTable(
  "role_template_versions",
  {
    templateId: text("template_id")
      .notNull()
      .references(() => roleTemplates.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: text("content", { mode: "json" }).$type<RoleTemplateContent>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.templateId, table.version] })],
);
