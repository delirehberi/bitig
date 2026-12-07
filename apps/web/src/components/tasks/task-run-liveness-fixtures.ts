import type { AgentRun, AgentRunState } from "@bitig/core";
import { POSSIBLY_STUCK_AFTER_MS } from "./task-run-liveness";

export const NOW = new Date("2026-11-30T12:00:00.000Z");
export const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
export const TWENTY_MIN_AGO = new Date(NOW.getTime() - 20 * 60_000).toISOString();
export const EXACTLY_STUCK = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS).toISOString();
export const OVER_STUCK = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS - 1).toISOString();
export const TWO_HOURS_AGO = new Date(NOW.getTime() - 2 * 3_600_000).toISOString();

export function makeRun(state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000010",
    taskId: "01940000-0000-7000-8000-000000000011",
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    state,
    startedAt: TWO_HOURS_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}
