import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";
import { DEFAULT_PLATFORM_ROLE, DEFAULT_USER_STATUS, type PlatformRole, type UserStatus } from "@bitig/core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    nip05: text("nip05"),
    platformRole: text("platform_role").$type<PlatformRole>().notNull().default(DEFAULT_PLATFORM_ROLE),
    status: text("status").$type<UserStatus>().notNull().default(DEFAULT_USER_STATUS),
    emailVerifiedAt: integer("email_verified_at"),
    runNotificationEmailEnabled: integer("run_notification_email_enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    lastLoginAt: integer("last_login_at"),
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    uniqueIndex("users_username_unique").on(table.username),
  ],
);

export type UserRecord = typeof users.$inferSelect;
export type InsertUserRecord = typeof users.$inferInsert;
