import { type AnySQLiteColumn, check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { ProjectMemoryEntry } from "@bitig/core";
import { projects, tasks } from "./schema";

const kindList = sql.raw("'architecture', 'convention', 'decision', 'gotcha', 'command', 'glossary', 'file_map'");
const statusList = sql.raw("'active', 'needs_verify', 'superseded'");

/**
 * Project memory (#BIT-230). Full text lives here; Vectorize holds only the entry ID and filter
 * fields. `superseded_by` links a retired entry to the one that replaces it.
 */
export const projectMemory = sqliteTable(
  "project_memory",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ProjectMemoryEntry["kind"]>().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    tags: text("tags", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    roleScope: text("role_scope").notNull().default("all"),
    status: text("status").$type<ProjectMemoryEntry["status"]>().notNull().default("active"),
    sourceTaskId: text("source_task_id").references(() => tasks.id, { onDelete: "set null" }),
    sourceRoleId: text("source_role_id"),
    sourceCommit: text("source_commit"),
    supersededBy: text("superseded_by").references((): AnySQLiteColumn => projectMemory.id, {
      onDelete: "set null",
    }),
    verifiedAt: integer("verified_at"),
    updatedAt: integer("updated_at").notNull(),
    authoritative: integer("authoritative").notNull().default(0),
    contradiction: text("contradiction"),
  },
  (table) => [
    index("project_memory_project_status_idx").on(table.projectId, table.status),
    check("project_memory_kind_check", sql`${table.kind} IN (${kindList})`),
    check("project_memory_status_check", sql`${table.status} IN (${statusList})`),
  ],
);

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
