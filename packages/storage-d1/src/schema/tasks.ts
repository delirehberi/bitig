import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_IS_PUBLIC,
  DEFAULT_TASK_STATUS,
  type ChecklistItem,
  type RunNotificationLevel,
  type TaskActivityEntry,
  type TaskPriority,
  type TaskStatus,
} from "@bitig/core";
import { projects } from "./projects";

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    title: text("title").notNull(),
    description: text("description").notNull().default(DEFAULT_DESCRIPTION),
    status: text("status").$type<TaskStatus>().notNull().default(DEFAULT_TASK_STATUS),
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(DEFAULT_IS_PUBLIC),
    dueDate: text("due_date"),
    priority: text("priority").$type<TaskPriority>(),
    labels: text("labels", { mode: "json" }).$type<string[]>(),
    order: real("order"),
    checklist: text("checklist", { mode: "json" }).$type<ChecklistItem[]>(),
    needsHuman: text("needs_human"),
    pendingApproval: integer("pending_approval", { mode: "boolean" }),
    dependsOn: text("depends_on", { mode: "json" }).$type<string[]>(),
    runNotificationLevel: text("run_notification_level").$type<RunNotificationLevel>(),
    /** Conversation the task was drafted in (#BIT-275). */
    sourceThreadId: text("source_thread_id"),
    /** Role template the task is assigned to (#BIT-231). */
    roleId: text("role_id"),
    number: integer("number"),
    startedAt: integer("started_at"),
    completedAt: integer("completed_at"),
    createdBy: text("created_by"),
    startedBy: text("started_by"),
    completedBy: text("completed_by"),
    updatedBy: text("updated_by"),
    activity: text("activity", { mode: "json" }).$type<TaskActivityEntry[]>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("tasks_project_id_idx").on(table.projectId),
    index("tasks_parent_id_idx").on(table.parentId),
    index("tasks_status_idx").on(table.status),
    index("tasks_order_idx").on(table.order),
    uniqueIndex("tasks_project_number_idx").on(table.projectId, table.number),
  ],
);

export type TaskRecord = typeof tasks.$inferSelect;
export type InsertTaskRecord = typeof tasks.$inferInsert;
