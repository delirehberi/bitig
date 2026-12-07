import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { RoleAutonomy } from "@bitig/core";
import { organisations } from "./organisations";
import { roleTemplates } from "./role-templates";

/**
 * An organisation's role for one template. Override columns are null when the role reads the
 * template; `autonomy` and `budget_tokens` have no template counterpart and default when null.
 */
export const orgRoles = sqliteTable(
  "org_roles",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    templateId: text("template_id")
      .notNull()
      .references(() => roleTemplates.id, { onDelete: "cascade" }),
    forkedFromVersion: integer("forked_from_version").notNull(),
    ignoredVersion: integer("ignored_version"),
    customized: integer("customized", { mode: "boolean" }).notNull(),
    name: text("name"),
    description: text("description"),
    systemPrompt: text("system_prompt"),
    capabilities: text("capabilities", { mode: "json" }).$type<string[]>(),
    toolAllowlist: text("tool_allowlist", { mode: "json" }).$type<string[]>(),
    defaultRunProfile: text("default_run_profile"),
    handoffTargets: text("handoff_targets", { mode: "json" }).$type<string[]>(),
    autonomy: text("autonomy").$type<RoleAutonomy>(),
    budgetTokens: integer("budget_tokens"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [uniqueIndex("org_roles_org_template_unique").on(table.orgId, table.templateId)],
);
