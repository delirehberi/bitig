import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { ProviderHealthStatus, ProviderHealthUntilSource } from "@bitig/core";
import { organisations } from "./organisations";

/**
 * A provider usage window or temporary cooldown on one host (plan section 3). Scoped per org and host,
 * because each host can be signed in to its own accounts.
 */
export const providerHealth = sqliteTable(
  "provider_health",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    hostId: text("host_id").notNull(),
    providerInstanceId: text("provider_instance_id").notNull(),
    /** The account pool the limit applies to; '' is the provider's default pool. */
    pool: text("pool").notNull().default(""),
    status: text("status").$type<ProviderHealthStatus>().notNull(),
    since: integer("since").notNull(),
    until: integer("until").notNull(),
    untilSource: text("until_source").$type<ProviderHealthUntilSource>().notNull(),
    reason: text("reason"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("provider_health_scope_unique").on(
      table.orgId,
      table.hostId,
      table.providerInstanceId,
      table.pool,
    ),
    index("provider_health_org_host_until_idx").on(table.orgId, table.hostId, table.until),
  ],
);

export type ProviderHealthRecord = typeof providerHealth.$inferSelect;
export type InsertProviderHealthRecord = typeof providerHealth.$inferInsert;
