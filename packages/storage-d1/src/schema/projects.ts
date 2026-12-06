import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_ORGANISATION_ID,
  DEFAULT_PROJECT_KIND,
  type ProjectKind,
  type ProjectResource,
  type RunNotificationLevel,
} from "@bitig/core";
import { organisations } from "./organisations";

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .default(DEFAULT_ORGANISATION_ID)
      .references(() => organisations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(DEFAULT_DESCRIPTION),
    kind: text("kind").$type<ProjectKind>().notNull().default(DEFAULT_PROJECT_KIND),
    resources: text("resources", { mode: "json" }).$type<ProjectResource[]>(),
    key: text("key"),
    archived: integer("archived", { mode: "boolean" }),
    runNotificationLevel: text("run_notification_level").$type<RunNotificationLevel>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("projects_org_id_idx").on(table.orgId),
    uniqueIndex("projects_org_key_unique").on(table.orgId, table.key),
  ],
);

export type ProjectRecord = typeof projects.$inferSelect;
export type InsertProjectRecord = typeof projects.$inferInsert;
