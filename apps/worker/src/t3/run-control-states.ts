import type { AgentRun } from "@bitig/core";

/** Run states a person can steer, pause or stop: the run has a live turn or is waiting on one. */
export const ACTIVE_STATES = new Set<AgentRun["state"]>(["working", "waiting_for_approval", "waiting_subagent"]);
