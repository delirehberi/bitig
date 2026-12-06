import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { T3ModelSelectionOption } from "@bitig/core";
import { organisations } from "./organisations";

export const runLevelModels = sqliteTable(
  "run_level_models",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    levelKey: text("level_key").notNull(),
    hostId: text("host_id"),
    providerInstanceId: text("provider_instance_id").notNull(),
    model: text("model").notNull(),
    options: text("options", { mode: "json" }).$type<T3ModelSelectionOption[]>(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("run_level_models_org_level_host_unique").on(
      table.orgId,
      table.levelKey,
      table.hostId,
    ),
  ],
);

export type RunLevelModelRecord = typeof runLevelModels.$inferSelect;
export type InsertRunLevelModelRecord = typeof runLevelModels.$inferInsert;
