import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_WEBHOOK_ENABLED,
  DEFAULT_WEBHOOK_PROVIDER,
  type TaskPriority,
  type WebhookMapping,
  type WebhookProvider,
} from "@bitig/core";
import { projects } from "./projects";

export type WebhookMappingRecord = WebhookMapping & {
  skipPendingFeedback?: boolean | undefined;
};

export const webhooks = sqliteTable(
  "webhooks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    provider: text("provider").$type<WebhookProvider>().notNull().default(DEFAULT_WEBHOOK_PROVIDER),
    token: text("token").notNull(),
    enabled: integer("enabled", { mode: "boolean" })
      .notNull()
      .default(DEFAULT_WEBHOOK_ENABLED),
    mapping: text("mapping", { mode: "json" }).$type<WebhookMappingRecord>(),
    defaultPriority: text("default_priority").$type<TaskPriority>(),
    defaultLabels: text("default_labels", { mode: "json" }).$type<string[]>(),
    triggerCount: integer("trigger_count").notNull().default(0),
    lastTriggeredAt: integer("last_triggered_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("webhooks_project_id_idx").on(table.projectId),
    uniqueIndex("webhooks_token_idx").on(table.token),
  ],
);

export type WebhookRecord = typeof webhooks.$inferSelect;
export type InsertWebhookRecord = typeof webhooks.$inferInsert;
