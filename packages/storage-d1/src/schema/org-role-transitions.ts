import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./organisations";

/** One organisation's automatic handoff switch and hop limit (#BIT-238). Absent rows mean the defaults. */
export const orgRoleTransitions = sqliteTable("org_role_transitions", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organisations.id, { onDelete: "cascade" }),
  automatic: integer("automatic", { mode: "boolean" }).notNull(),
  maxHops: integer("max_hops").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
