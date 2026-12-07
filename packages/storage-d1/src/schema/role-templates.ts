import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Global, versioned role templates (#BIT-229). Not scoped to an organisation: every org reads the
 * same rows. `version` is the current version; `role_template_versions` keeps each version's content
 * so an organisation's fork can be diffed against the template it was made from.
 */
export const roleTemplates = sqliteTable("role_templates", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  systemPrompt: text("system_prompt").notNull(),
  capabilities: text("capabilities", { mode: "json" }).$type<string[]>().notNull(),
  toolAllowlist: text("tool_allowlist", { mode: "json" }).$type<string[]>().notNull(),
  defaultRunProfile: text("default_run_profile").notNull(),
  handoffTargets: text("handoff_targets", { mode: "json" }).$type<string[]>().notNull(),
  updatedAt: integer("updated_at").notNull(),
});
