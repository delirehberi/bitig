import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export type AuthCodePurpose = "sign_in" | "register" | "email_change" | "account_delete";

export interface AuthCodePayload {
  username?: string | undefined;
  displayName?: string | undefined;
  inviteToken?: string | undefined;
  userId?: string | undefined;
}

export const authCodes = sqliteTable(
  "auth_codes",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    purpose: text("purpose").$type<AuthCodePurpose>().notNull().default("sign_in"),
    codeHash: text("code_hash").notNull(),
    payload: text("payload", { mode: "json" }).$type<AuthCodePayload>(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
  },
  (table) => [index("auth_codes_email_purpose_idx").on(table.email, table.purpose)],
);

export type AuthCodeRecord = typeof authCodes.$inferSelect;
export type InsertAuthCodeRecord = typeof authCodes.$inferInsert;
