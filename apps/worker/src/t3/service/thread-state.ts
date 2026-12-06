import { type AgentRunState, deriveLiveAgentRunState, type T3ThreadListItem } from "@bitig/core";
import type { T3LiveThreadReadout } from "../client/live-status";

export function liveThreadState(live: T3LiveThreadReadout): AgentRunState {
  return deriveLiveAgentRunState({
    thread: live.thread,
    recentRuns: live.recentRuns,
    pendingRequestIds: live.pendingRequestIds,
  });
}

export function listedThreadState(thread: T3ThreadListItem): AgentRunState {
  return deriveLiveAgentRunState({
    threadStatus: thread.status,
    pendingRequestCount: thread.pendingRequestCount,
    activeRunId: thread.activeRunId,
    settled: thread.settled,
    pendingBackgroundTasks: thread.pendingBackgroundTasks,
  });
}
