import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "./users";

export const whereYouLeftOff = sqliteTable("where_you_left_off", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastDismissedAt: integer("last_dismissed_at").notNull(),
});
