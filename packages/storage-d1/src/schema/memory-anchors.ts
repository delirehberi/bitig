import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projectMemory } from "./project-memory";

export const memoryAnchors = sqliteTable(
  "memory_anchors",
  {
    entryId: text("entry_id")
      .notNull()
      .references(() => projectMemory.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.path] }), index("memory_anchors_path_idx").on(table.path)],
);
