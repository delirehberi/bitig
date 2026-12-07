import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projects } from "./projects";
import { taskHandoffs } from "./task-handoffs";

/**
 * One row per curated handoff candidate (#BIT-237). It is written in the same batch as the memory
 * change, so a redelivered queue message cannot apply a candidate twice. Entry IDs deliberately
 * have no foreign key: deleting an entry must not make a redelivery create it again.
 */
export const memoryCurationItems = sqliteTable(
  "memory_curation_items",
  {
    handoffId: text("handoff_id")
      .notNull()
      .references(() => taskHandoffs.id, { onDelete: "cascade" }),
    itemIndex: integer("item_index").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    outcome: text("outcome").notNull(),
    entryId: text("entry_id").notNull(),
    supersededId: text("superseded_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.handoffId, table.itemIndex] })],
);
