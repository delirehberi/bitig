import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organisations } from "./organisations";

/** A host's failover chain, first to last, per org (plan section 4). Absent rows use the default chain. */
export const hostProviderOrders = sqliteTable(
  "host_provider_orders",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    hostId: text("host_id").notNull(),
    providerInstanceId: text("provider_instance_id").notNull(),
    position: integer("position").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("host_provider_orders_host_provider_unique").on(
      table.orgId,
      table.hostId,
      table.providerInstanceId,
    ),
    uniqueIndex("host_provider_orders_host_position_unique").on(table.orgId, table.hostId, table.position),
  ],
);

export type HostProviderOrderRecord = typeof hostProviderOrders.$inferSelect;
export type InsertHostProviderOrderRecord = typeof hostProviderOrders.$inferInsert;
