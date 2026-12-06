import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { ModelLevelSource, ModelLevelStatus, T3ModelSelectionOption } from "@bitig/core";
import { organisations } from "./organisations";

/**
 * Maps a catalog model to one run level on one host (plan section 4). A NULL host is the org-wide
 * default, as in `run_level_models`. Only `confirmed` rows drive failover.
 */
export const modelLevels = sqliteTable(
  "model_levels",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    hostId: text("host_id"),
    providerInstanceId: text("provider_instance_id").notNull(),
    model: text("model").notNull(),
    options: text("options", { mode: "json" }).$type<T3ModelSelectionOption[]>(),
    levelKey: text("level_key").notNull(),
    rank: integer("rank").notNull(),
    status: text("status").$type<ModelLevelStatus>().notNull(),
    source: text("source").$type<ModelLevelSource>().notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("model_levels_org_host_model_unique").on(
      table.orgId,
      table.hostId,
      table.providerInstanceId,
      table.model,
    ),
    uniqueIndex("model_levels_org_default_model_unique")
      .on(table.orgId, table.providerInstanceId, table.model)
      .where(sql`${table.hostId} IS NULL`),
    index("model_levels_org_host_level_rank_idx").on(table.orgId, table.hostId, table.levelKey, table.rank),
  ],
);

export type ModelLevelRecord = typeof modelLevels.$inferSelect;
export type InsertModelLevelRecord = typeof modelLevels.$inferInsert;
