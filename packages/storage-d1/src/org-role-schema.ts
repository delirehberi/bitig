import { integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { HandoffPacket, RoleAutonomy, RoleRoutingRule, RoleTemplateContent } from "@bitig/core";
import { organisations, tasks } from "./schema";

export const taskHandoffs = sqliteTable("task_handoffs", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  runId: text("run_id").notNull(),
  sourceRoleId: text("source_role_id").notNull(),
  packet: text("packet", { mode: "json" }).$type<HandoffPacket>().notNull(),
  createdAt: integer("created_at").notNull(),
  confirmedAt: integer("confirmed_at"),
  confirmedBy: text("confirmed_by"),
  nextRoleId: text("next_role_id"),
});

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

/** One organisation's automatic handoff switch and hop limit (#BIT-238). Absent rows mean the defaults. */
export const orgRoleTransitions = sqliteTable("org_role_transitions", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organisations.id, { onDelete: "cascade" }),
  automatic: integer("automatic", { mode: "boolean" }).notNull(),
  maxHops: integer("max_hops").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** One organisation's role routing rules and confidence threshold (#BIT-236). Absent rows mean the defaults. */
export const orgRoleRouting = sqliteTable("org_role_routing", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organisations.id, { onDelete: "cascade" }),
  rules: text("rules", { mode: "json" }).$type<RoleRoutingRule[]>().notNull(),
  confidenceThreshold: real("confidence_threshold").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
