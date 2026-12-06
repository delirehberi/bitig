import { sqliteTable, text, index, check } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const mcpTokens = sqliteTable(
  "mcp_tokens",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().default("01a10000-0000-7000-8000-000000000001"),
    label: text("label").notNull(),
    transport: text("transport", { enum: ["bearer", "query"] }).notNull(),
    digest: text("digest").notNull().unique(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
  },
  (table) => [
    index("mcp_tokens_org_id_idx").on(table.orgId),
    check("mcp_tokens_transport_check", sql`${table.transport} IN ('bearer', 'query')`),
  ],
);
