import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { HOST_PROJECTS_ROOT_USER, type T3HostKind } from "@bitig/core";

export const t3OauthStates = sqliteTable("t3_oauth_states", {
  state: text("state").primaryKey(),
  orgId: text("org_id").notNull().default("01a10000-0000-7000-8000-000000000001"),
  hostId: text("host_id"),
  label: text("label"),
  kind: text("kind").$type<T3HostKind>().notNull().default("user"),
  projectsRoot: text("projects_root").notNull().default(HOST_PROJECTS_ROOT_USER),
  mcpUrl: text("mcp_url").notNull(),
  issuer: text("issuer").notNull(),
  tokenEndpoint: text("token_endpoint").notNull(),
  clientId: text("client_id").notNull(),
  codeVerifier: text("code_verifier").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export type T3OauthStateRecord = typeof t3OauthStates.$inferSelect;
export type InsertT3OauthStateRecord = typeof t3OauthStates.$inferInsert;
