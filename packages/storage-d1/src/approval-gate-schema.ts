import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ApprovalGateSettings } from "@bitig/core";
import { projects, tasks } from "./schema";

/** A project's default approval gates (#BIT-288). */
export const projectApprovalGates = sqliteTable("project_approval_gates", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  gates: text("gates", { mode: "json" }).$type<ApprovalGateSettings>().notNull(),
  updatedBy: text("updated_by"),
  updatedAt: integer("updated_at").notNull(),
});

/** A task's overrides of its project's approval gates (#BIT-288). */
export const taskApprovalGates = sqliteTable("task_approval_gates", {
  taskId: text("task_id")
    .primaryKey()
    .references(() => tasks.id, { onDelete: "cascade" }),
  gates: text("gates", { mode: "json" }).$type<ApprovalGateSettings>().notNull(),
  updatedBy: text("updated_by"),
  updatedAt: integer("updated_at").notNull(),
});
