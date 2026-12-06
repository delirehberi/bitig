import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import type { AiRouterApiStyle } from "@bitig/core";
import { organisations } from "./organisations";

export const orgAiRouterSettings = sqliteTable("org_ai_router_settings", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organisations.id, { onDelete: "cascade" }),
  baseUrl: text("base_url").notNull(),
  model: text("model").notNull(),
  apiStyle: text("api_style").$type<AiRouterApiStyle>().notNull().default("cloudflare-run"),
  encryptedApiToken: text("encrypted_api_token"),
  tokenIv: text("token_iv"),
  tokenLast4: text("token_last4"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  updatedBy: text("updated_by"),
  updatedAt: integer("updated_at").notNull(),
});

export type OrgAiRouterSettingsRecord = typeof orgAiRouterSettings.$inferSelect;
export type InsertOrgAiRouterSettingsRecord = typeof orgAiRouterSettings.$inferInsert;
