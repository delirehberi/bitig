import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { tasks } from "./tasks";

export type T3RunRequestKind = "launch" | "reply" | "message";

export type T3RunRequestState = "queued" | "dispatching" | "delivered" | "failed" | "cancelled";

export const t3RunRequests = sqliteTable(
  "t3_run_requests",
  {
    sequence: integer("sequence").primaryKey({ autoIncrement: true }),
    id: text("id").notNull().unique(),
    orgId: text("org_id").notNull(),
    hostId: text("host_id"),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: text("kind").$type<T3RunRequestKind>().notNull(),
    payload: text("payload").notNull(),
    state: text("state").$type<T3RunRequestState>().notNull().default("queued"),
    claimToken: text("claim_token"),
    leaseUntil: integer("lease_until"),
    attempted: integer("attempted").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("t3_run_requests_pending_idx").on(table.orgId, table.taskId, table.state, table.sequence),
  ],
);

export type T3RunRequestRecord = typeof t3RunRequests.$inferSelect;
export type InsertT3RunRequestRecord = typeof t3RunRequests.$inferInsert;
