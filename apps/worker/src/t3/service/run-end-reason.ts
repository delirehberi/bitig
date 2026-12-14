import { type AgentRun, isActiveAgentRunState, toRunEndReason, toTimestamp, type TurnEnd } from "@bitig/core";
import type { T3ServiceDeps } from "./deps";

interface TurnEndReading {
  readonly turnEnd: TurnEnd | undefined;
  readonly now: number;
  /** When T3 last changed the thread, when the thread list says so. */
  readonly threadUpdatedAt?: string | undefined;
}

function isAfter(time: string | undefined, reference: string): boolean {
  return time !== undefined && Date.parse(time) > Date.parse(reference);
}

/**
 * Stores why an ended run ended (#BIT-459). An unchanged reason is only written again when the thread
 * changed since, so `hasReadThreadEnd` stays true for it.
 */
export async function saveRunEndReason(
  deps: Pick<T3ServiceDeps, "store">,
  run: AgentRun,
  { turnEnd, now, threadUpdatedAt }: TurnEndReading,
): Promise<AgentRun> {
  if (!turnEnd || isActiveAgentRunState(run.state)) return run;
  const reason = toRunEndReason(turnEnd, toTimestamp(new Date(now)));
  const stored = run.endReason;
  const isSame = stored?.category === reason.category && stored.text === reason.text;
  if (isSame && !isAfter(threadUpdatedAt, stored.at)) return run;
  return (await deps.store.endReasons.save(run, reason)) ?? run;
}

/** Whether Bitig already read how this thread ended, and T3 has not changed the thread since. */
export function hasReadThreadEnd(run: AgentRun, threadUpdatedAt: string | undefined): boolean {
  if (isActiveAgentRunState(run.state) || run.endReason === undefined || threadUpdatedAt === undefined) return false;
  return !isAfter(threadUpdatedAt, run.endReason.at);
}
