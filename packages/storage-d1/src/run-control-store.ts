import { and, eq, isNull, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { agentRuns } from "./schema";

const CONTROL_LEASE_MS = 120_000;

export class D1RunControlStore {
  private readonly db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1);
  }

  async claim(runId: string, requestId: string, now: number): Promise<boolean> {
    const rows = await this.db.update(agentRuns)
      .set({ controlRequestId: requestId, controlLockedUntil: now + CONTROL_LEASE_MS })
      .where(and(eq(agentRuns.id, runId), or(isNull(agentRuns.controlRequestId), lte(agentRuns.controlLockedUntil, now))))
      .returning({ id: agentRuns.id });
    return rows.length === 1;
  }

  async release(runId: string, requestId: string): Promise<void> {
    await this.db.update(agentRuns).set({ controlRequestId: null, controlLockedUntil: 0 })
      .where(and(eq(agentRuns.id, runId), eq(agentRuns.controlRequestId, requestId)));
  }

  async setPauseRequested(runId: string, pauseRequested: boolean, now: number): Promise<void> {
    await this.db.update(agentRuns).set({ pauseRequested, updatedAt: now }).where(eq(agentRuns.id, runId));
  }
}
