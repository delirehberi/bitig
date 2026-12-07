import { z } from "zod";

export const AGENT_RUN_STATES = [
  "queued",
  "working",
  "waiting_for_approval",
  /** The session handed a related task to a child T3 session and waits for it to finish (#BIT-141). */
  "waiting_subagent",
  /**
   * Bitig owns the run until `resume_at` (BIT-294): it waits for a same-provider retry or a provider
   * switch (#BIT-297), or for every provider at its level to come back (#BIT-299).
   */
  "limited",
  "finished",
  "failed",
  "stopped",
  "offline",
] as const;

export type AgentRunState = (typeof AGENT_RUN_STATES)[number];
export const AgentRunStateSchema = z.enum(AGENT_RUN_STATES);

/**
 * `limited` counts as active for its task and for umbrella batches (#BIT-299), but it holds no host
 * slot: the work queue's host cap lists its own slot-holding states.
 */
export const ACTIVE_AGENT_RUN_STATES = [
  "queued",
  "working",
  "waiting_for_approval",
  "waiting_subagent",
  "limited",
] as const;
export type ActiveAgentRunState = (typeof ACTIVE_AGENT_RUN_STATES)[number];

/**
 * Whether a T3 run state represents an active session: running, waiting on a person (#BIT-126),
 * waiting on a child task's T3 session (#BIT-141), or paused by Bitig until a provider is
 * available again (#BIT-299).
 */
export function isActiveAgentRunState(state: AgentRunState): state is ActiveAgentRunState {
  return (ACTIVE_AGENT_RUN_STATES as readonly AgentRunState[]).includes(state);
}

/**
 * Thread statuses the live "Working now" view asks `t3_thread_list` for (#BIT-218). Filtering on
 * the host keeps quiet active threads from falling off a newest-first page.
 */
export const T3_ACTIVE_THREAD_STATUSES = ["running", "starting", "preparing", "queued", "waiting"] as const;

/**
 * Run states in which a thread may switch models: it waits on a person, or its turn has ended
 * (finished, stopped, or failed, which covers usage-limit stops). Never mid-turn (`working`), and
 * never `offline`, where the host cannot be reached.
 */
const T3_MODEL_SWITCH_ALLOWED_STATES: readonly AgentRunState[] = [
  "waiting_for_approval",
  "finished",
  "stopped",
  "failed",
];

export function canSwitchT3Model(state: AgentRunState): boolean {
  return T3_MODEL_SWITCH_ALLOWED_STATES.includes(state);
}
