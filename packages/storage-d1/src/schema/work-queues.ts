import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { DEFAULT_ORGANISATION_ID, type WorkQueueState } from "@bitig/core";

export const workQueues = sqliteTable(
  "work_queues",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().default(DEFAULT_ORGANISATION_ID),
    createdBy: text("created_by").notNull(),
    prompt: text("prompt").notNull(),
    state: text("state").$type<WorkQueueState>().notNull().default("planning"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("work_queues_org_state_idx").on(table.orgId, table.state)],
);

export type WorkQueueRecord = typeof workQueues.$inferSelect;
