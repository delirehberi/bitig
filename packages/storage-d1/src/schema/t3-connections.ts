import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { HOST_PROJECTS_ROOT_USER, type T3HostKind } from "@bitig/core";

export const t3Connections = sqliteTable(
  "t3_connections",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().default("01a10000-0000-7000-8000-000000000001"),
    label: text("label"),
    kind: text("kind").$type<T3HostKind>().notNull().default("user"),
    projectsRoot: text("projects_root").notNull().default(HOST_PROJECTS_ROOT_USER),
    mcpUrl: text("mcp_url").notNull(),
    issuer: text("issuer").notNull(),
    clientId: text("client_id").notNull(),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    tokenIv: text("token_iv").notNull(),
    scope: text("scope").notNull(),
    expiresAt: integer("expires_at").notNull(),
    connectedAt: integer("connected_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    /** Null means the code default (`DEFAULT_HOST_MAX_PARALLEL_RUNS`) applies. */
    maxParallelRuns: integer("max_parallel_runs"),
  },
  (table) => [
    uniqueIndex("t3_connections_org_mcp_url_unique").on(table.orgId, table.mcpUrl),
    index("t3_connections_org_id_idx").on(table.orgId),
  ],
);

export type T3ConnectionRecord = typeof t3Connections.$inferSelect;
export type InsertT3ConnectionRecord = typeof t3Connections.$inferInsert;
