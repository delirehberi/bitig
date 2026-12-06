import { sqliteTable, text, integer, uniqueIndex } from "drizzle-orm/sqlite-core";

export const organisations = sqliteTable(
  "organisations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (table) => [uniqueIndex("organisations_slug_unique").on(table.slug)],
);

export type OrganisationRecord = typeof organisations.$inferSelect;
export type InsertOrganisationRecord = typeof organisations.$inferInsert;
