import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organisations } from "./organisations";

export const runLevels = sqliteTable(
  "run_levels",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    description: text("description").notNull(),
    sortOrder: integer("sort_order").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("run_levels_org_key_unique").on(table.orgId, table.key),
    index("run_levels_org_sort_idx").on(table.orgId, table.sortOrder),
  ],
);

export type RunLevelRecord = typeof runLevels.$inferSelect;
export type InsertRunLevelRecord = typeof runLevels.$inferInsert;
