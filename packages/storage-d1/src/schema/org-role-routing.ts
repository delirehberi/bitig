import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { RoleRoutingRule } from "@bitig/core";
import { organisations } from "./organisations";

/** One organisation's role routing rules and confidence threshold (#BIT-236). Absent rows mean the defaults. */
export const orgRoleRouting = sqliteTable("org_role_routing", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organisations.id, { onDelete: "cascade" }),
  rules: text("rules", { mode: "json" }).$type<RoleRoutingRule[]>().notNull(),
  confidenceThreshold: real("confidence_threshold").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
