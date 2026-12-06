import {
  isPullRequestWatchBackgroundTaskId,
  type T3PendingBackgroundTask,
  type T3RunSummary,
  type T3ThreadSummary,
} from "./live";
import type { AgentRunState } from "./run-states";

/** T3 statuses of a run or thread that did not complete. */
const ENDED_STATUS_STATES: ReadonlyMap<string, AgentRunState> = new Map([
  ["failed", "failed"],
  ["rolled_back", "failed"],
  ["interrupted", "stopped"],
  ["cancelled", "stopped"],
]);

/** Thread statuses that decide the Bitig state on their own. */
const THREAD_STATUS_STATES: ReadonlyMap<string, AgentRunState> = new Map([
  ...ENDED_STATUS_STATES,
  ["running", "working"],
  ["starting", "working"],
  ["preparing", "working"],
  ["queued", "working"],
  ["pending", "working"],
  ["waiting", "working"],
]);

interface LiveAgentRunStateInput {
  readonly threadStatus?: string | null | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly pendingRequestCount?: number | undefined;
  readonly latestRunStatus?: string | null | undefined;
  readonly settled?: boolean | undefined;
  readonly pendingQuestionIds?: readonly string[] | undefined;
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
  readonly thread?: T3ThreadSummary | undefined;
  readonly recentRuns?: readonly T3RunSummary[] | undefined;
  readonly pendingRequestIds?: readonly string[] | undefined;
}

function hasPendingRequests(input: LiveAgentRunStateInput): boolean {
  const pendingIds = input.pendingQuestionIds ?? input.pendingRequestIds ?? [];
  const pendingRequestCount = input.pendingRequestCount ?? input.thread?.pendingRequestCount ?? 0;
  return pendingIds.length > 0 || pendingRequestCount > 0;
}

/** Background work the agent waits on; a pull request watch does not keep the run working. */
function hasPendingBackgroundWork(input: LiveAgentRunStateInput): boolean {
  const tasks = input.pendingBackgroundTasks ?? input.thread?.pendingBackgroundTasks ?? [];
  return tasks.some((task) => {
    const id = task.taskId.trim();
    return id.length > 0 && !isPullRequestWatchBackgroundTaskId(id);
  });
}

interface ResolvedThreadStatus {
  readonly status: string;
  readonly latestRunStatus: string;
  readonly hasActiveRun: boolean;
}

function resolveLatestRunStatus({ latestRunStatus, recentRuns }: LiveAgentRunStateInput): string {
  const latestRun = recentRuns?.[0];
  return latestRunStatus ?? latestRun?.status ?? latestRun?.state ?? "";
}

function resolveThreadStatus(input: LiveAgentRunStateInput): ResolvedThreadStatus {
  const latestRunStatus = resolveLatestRunStatus(input);
  return {
    status: input.threadStatus ?? input.thread?.status ?? latestRunStatus,
    latestRunStatus,
    hasActiveRun: Boolean(input.activeRunId ?? input.thread?.activeRunId),
  };
}

function deriveIdleThreadState(
  { latestRunStatus, hasActiveRun }: ResolvedThreadStatus,
  backgroundWork: boolean,
  settled: boolean,
): AgentRunState {
  const ended = ENDED_STATUS_STATES.get(latestRunStatus);
  if (ended) return ended;
  if (backgroundWork) return "working";
  if (latestRunStatus === "completed" || settled) return "finished";
  return hasActiveRun ? "working" : "finished";
}

/**
 * Maps a T3 thread's live read state, pending requests, and pending background work onto Bitig's
 * display-only `AgentRunState`. Never mutates the Bitig task's status.
 */
export function deriveLiveAgentRunState(input: LiveAgentRunStateInput): AgentRunState {
  if (hasPendingRequests(input)) return "waiting_for_approval";

  const resolved = resolveThreadStatus(input);
  const backgroundWork = hasPendingBackgroundWork(input);
  const settled = input.settled === true;
  const known = THREAD_STATUS_STATES.get(resolved.status);
  if (known) return known;
  if (resolved.status === "completed") return backgroundWork ? "working" : "finished";
  if (resolved.status === "idle") return deriveIdleThreadState(resolved, backgroundWork, settled);
  return settled && !resolved.hasActiveRun && !backgroundWork ? "finished" : "working";
}
