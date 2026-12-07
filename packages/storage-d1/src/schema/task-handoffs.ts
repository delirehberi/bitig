import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { HandoffPacket } from "@bitig/core";
import { tasks } from "./tasks";
import { organisations } from "./organisations";

export const taskHandoffs = sqliteTable("task_handoffs", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => organisations.id, { onDelete: "cascade" }),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  runId: text("run_id").notNull(),
  sourceRoleId: text("source_role_id").notNull(),
  packet: text("packet", { mode: "json" }).$type<HandoffPacket>().notNull(),
  createdAt: integer("created_at").notNull(),
  confirmedAt: integer("confirmed_at"),
  confirmedBy: text("confirmed_by"),
  nextRoleId: text("next_role_id"),
});
