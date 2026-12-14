import { and, eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
  type AgentRun,
  type AgentRunState,
  isActiveAgentRunState,
  type RunEndReason,
  RunEndReasonSchema,
} from "@bitig/core";
import { type AgentRunRecord, agentRuns } from "../schema";
import { toAgentRun } from "./agent-run-row";

/**
 * Clears a stored end reason when the run moves to a state in which it works again (#BIT-459). A
 * `limited` run keeps it: Bitig paused that run because of it.
 */
export function endReasonColumnFor(state: AgentRunState | undefined): Partial<AgentRunRecord> {
  return state !== undefined && state !== "limited" && isActiveAgentRunState(state) ? { endReason: null } : {};
}

/** Why each task's run ended or went quiet (#BIT-459). */
export class AgentRunEndReasonStore {
  private readonly db: DrizzleD1Database;

  constructor(d1: D1Database) {
    this.db = drizzle(d1);
  }

  /** Resolves to `undefined` when the stored run was replaced or changed state after `run` was read. */
  async save(
    run: Pick<AgentRun, "taskId" | "id" | "threadId" | "state">,
    endReason: RunEndReason,
  ): Promise<AgentRun | undefined> {
    const rows = await this.db
      .update(agentRuns)
      .set({ endReason: RunEndReasonSchema.parse(endReason) })
      .where(
        and(
          eq(agentRuns.taskId, run.taskId),
          eq(agentRuns.id, run.id),
          eq(agentRuns.threadId, run.threadId),
          eq(agentRuns.state, run.state),
        ),
      )
      .returning();
    return rows[0] ? toAgentRun(rows[0]) : undefined;
  }
}
