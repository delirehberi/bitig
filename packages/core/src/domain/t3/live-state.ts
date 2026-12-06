import {
  isPullRequestWatchBackgroundTaskId,
  type T3PendingBackgroundTask,
  type T3RunSummary,
  type T3ThreadSummary,
} from "./live";
import type { AgentRunState } from "./run-states";

/**
 * Maps a T3 thread's live read state, pending requests, and pending background work onto Bitig's
 * display-only `AgentRunState`. Never mutates the Bitig task's status.
 */
export function deriveLiveAgentRunState(input: {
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
}): AgentRunState {
  const threadStatus = input.threadStatus ?? input.thread?.status ?? undefined;
  const activeRunId = input.activeRunId ?? input.thread?.activeRunId ?? undefined;
  const pendingRequestCount = input.pendingRequestCount ?? input.thread?.pendingRequestCount;
  const latestRun = input.recentRuns?.[0];
  const latestRunStatus = input.latestRunStatus ?? latestRun?.status ?? latestRun?.state ?? undefined;
  const pendingIds = input.pendingQuestionIds ?? input.pendingRequestIds;
  const pendingBackgroundTasks = input.pendingBackgroundTasks ?? input.thread?.pendingBackgroundTasks;
  const hasPendingBackgroundWork =
    pendingBackgroundTasks?.some((task) => {
      const id = task.taskId.trim();
      return id.length > 0 && !isPullRequestWatchBackgroundTaskId(id);
    }) ?? false;

  if (
    (pendingIds && pendingIds.length > 0) ||
    (pendingRequestCount !== undefined && pendingRequestCount > 0)
  ) {
    return "waiting_for_approval";
  }

  const status = threadStatus ?? latestRunStatus ?? undefined;
  switch (status) {
    case "running":
    case "starting":
    case "preparing":
    case "queued":
    case "pending":
    case "waiting":
      return "working";
    case "failed":
    case "rolled_back":
      return "failed";
    case "interrupted":
    case "cancelled":
      return "stopped";
    case "completed":
      return hasPendingBackgroundWork ? "working" : "finished";
    case "idle":
      if (latestRunStatus === "failed" || latestRunStatus === "rolled_back") {
        return "failed";
      }
      if (latestRunStatus === "interrupted" || latestRunStatus === "cancelled") {
        return "stopped";
      }
      if (hasPendingBackgroundWork) {
        return "working";
      }
      if (latestRunStatus === "completed" || input.settled === true) {
        return "finished";
      }
      return activeRunId ? "working" : "finished";
    default:
      if (activeRunId || hasPendingBackgroundWork) return "working";
      if (input.settled === true) return "finished";
      return "working";
  }
}
