import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { whereYouLeftOff } from "./schema";

export class D1WhereYouLeftOffStore {
  private readonly db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1);
  }

  async getLastDismissedAt(userId: string): Promise<number | null> {
    const row = await this.db
      .select({ lastDismissedAt: whereYouLeftOff.lastDismissedAt })
      .from(whereYouLeftOff)
      .where(eq(whereYouLeftOff.userId, userId))
      .get();
    return row?.lastDismissedAt ?? null;
  }

  async initialize(userId: string, at = Date.now()): Promise<number> {
    await this.db.insert(whereYouLeftOff).values({ userId, lastDismissedAt: at }).onConflictDoNothing();
    const lastDismissedAt = await this.getLastDismissedAt(userId);
    if (lastDismissedAt === null) throw new Error(`initializing dashboard cursor for user ${userId} returned no row`);
    return lastDismissedAt;
  }

  async dismiss(userId: string, at = Date.now()): Promise<number> {
    await this.db
      .insert(whereYouLeftOff)
      .values({ userId, lastDismissedAt: at })
      .onConflictDoUpdate({
        target: whereYouLeftOff.userId,
        set: { lastDismissedAt: at },
      });
    return at;
  }
}
