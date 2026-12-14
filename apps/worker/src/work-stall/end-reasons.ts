import { type AgentRun, type DetectedWorkStall, isActiveAgentRunState, toRunEndReason, toTimestamp } from "@bitig/core";
import { type LiveRunReadDeps, readLiveRunActivity } from "../t3/silent-runs";
import { isPlaceholderThreadId } from "../t3/service/queue-payloads";

/** Threads one organisation's sweep reads per tick, so unreachable hosts cannot exhaust it. */
const END_REASON_READ_LIMIT = 5;
const END_REASON_READ_TIMEOUT_MS = 10_000;
const READABLE_STATES: ReadonlySet<AgentRun["state"]> = new Set<AgentRun["state"]>([
  "waiting_subagent",
  "finished",
  "failed",
  "stopped",
]);

function lacksEndReason(run: AgentRun): boolean {
  const hasThread = run.hostId !== undefined && !isPlaceholderThreadId(run.threadId);
  return hasThread && run.endReason === undefined && READABLE_STATES.has(run.state);
}

/** An umbrella that waits on children keeps only an error: its last ordinary message explains nothing. */
async function readEndReason(deps: LiveRunReadDeps, run: AgentRun): Promise<AgentRun | undefined> {
  try {
    const { state, turnEnd } = await readLiveRunActivity(deps, run, AbortSignal.timeout(END_REASON_READ_TIMEOUT_MS));
    if (!turnEnd || isActiveAgentRunState(state)) return undefined;
    if (run.state === "waiting_subagent" && !turnEnd.isError) return undefined;
    return await deps.store.endReasons.save(run, toRunEndReason(turnEnd, toTimestamp(new Date(deps.now))));
  } catch (error) {
    console.error("reading a stalled run's end reason failed", { runId: run.id, taskId: run.taskId, error });
    return undefined;
  }
}

/**
 * Reads why stalled runs ended when Bitig never stored it (#BIT-459 left two such cases): an umbrella
 * whose turn hit a limit after it started its children, and runs that ended before reasons were kept.
 */
export async function readMissingEndReasons(
  deps: LiveRunReadDeps,
  stalls: readonly DetectedWorkStall[],
  runs: readonly AgentRun[],
): Promise<AgentRun[]> {
  const stalledTaskIds = new Set(stalls.filter(({ subject }) => subject === "task").map(({ taskId }) => taskId));
  const unexplained = runs
    .filter((run) => stalledTaskIds.has(run.taskId) && lacksEndReason(run))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, END_REASON_READ_LIMIT);
  return (await Promise.all(unexplained.map((run) => readEndReason(deps, run)))).filter((run) => run !== undefined);
}
