import {
  type ActiveAgentRunState,
  type AgentRun,
  type AgentRunState,
  deriveLiveAgentRunState,
  isActiveAgentRunState,
  type StorageProvider,
  T3WorkspaceBusyError,
  type T3WorkspaceBusySession,
  taskCode,
} from "@bitig/core";
import { type T3McpClient, T3McpError } from "../client";
import { sameHostId, type T3ServiceDeps } from "./deps";
import { afterRunStateChange, resolveUmbrellaRunState } from "./run-state";

export async function assertRootWorkspaceFreeOffline(
  deps: T3ServiceDeps,
  hostId: string | undefined,
  t3ProjectId: string,
  ignoredTaskId?: string,
  currentTaskId?: string,
): Promise<void> {
  const candidates = (await deps.store.listAgentRuns()).filter(
    (run) =>
      sameHostId(run.hostId, hostId) &&
      run.t3ProjectId === t3ProjectId &&
      run.workspaceStrategy === "root" &&
      run.taskId !== ignoredTaskId &&
      run.taskId !== currentTaskId &&
      isActiveAgentRunState(run.state),
  );
  const firstBusy = candidates[0];
  if (firstBusy && isActiveAgentRunState(firstBusy.state)) {
    throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, firstBusy, firstBusy.state));
  }
}

/** Most threads `t3_thread_list` returns for one T3 project when the root-workspace guard checks it. */
const ROOT_WORKSPACE_THREAD_LIST_LIMIT = 100;

/**
 * Refuses a root-workspace launch while another task's T3 session is active in the same T3
 * project's root checkout on the same host (#BIT-134, #BIT-147). Only runs Bitig recorded with
 * `workspaceStrategy: "root"` count: isolated worktrees never collide, project-level threads do not
 * edit the codebase, and threads started outside Bitig (or before the strategy was stored) have no
 * known workspace.
 *
 * Stored run states can be stale, so each candidate is re-checked against T3 and the result is
 * saved like `listT3RunsLive` does. A run whose thread T3 cannot read is saved as `offline`
 * (as `getTaskT3RunLiveStatus` does), so a deleted thread cannot block launches forever.
 */
export async function assertRootWorkspaceFree(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient,
  hostId: string | undefined,
  t3ProjectId: string,
  now: number,
  ignoredTaskId?: string,
  currentTaskId?: string,
): Promise<void> {
  const candidates = (await deps.store.listAgentRuns()).filter(
    (run) =>
      sameHostId(run.hostId, hostId) &&
      run.t3ProjectId === t3ProjectId &&
      run.workspaceStrategy === "root" &&
      run.taskId !== ignoredTaskId &&
      run.taskId !== currentTaskId &&
      isActiveAgentRunState(run.state),
  );
  if (candidates.length === 0) {
    return;
  }

  for (const run of candidates) {
    if (run.threadId.startsWith("queued:")) {
      throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, run, "queued"));
    }
  }

  // A T3McpError here propagates: the host is unreachable, so the launch could not succeed either.
  const listed = await mcpClient.listThreads({
    allProjects: false,
    projectId: t3ProjectId,
    includeSubagents: false,
    limit: ROOT_WORKSPACE_THREAD_LIST_LIMIT,
  });
  const listedById = new Map(listed.map((thread) => [thread.threadId, thread]));

  for (const run of candidates) {
    const listedThread = listedById.get(run.threadId);
    let liveState: AgentRunState;
    if (listedThread) {
      liveState = deriveLiveAgentRunState({
        threadStatus: listedThread.status,
        pendingRequestCount: listedThread.pendingRequestCount,
        activeRunId: listedThread.activeRunId,
        settled: listedThread.settled,
        pendingBackgroundTasks: listedThread.pendingBackgroundTasks,
      });
    } else {
      try {
        const live = await mcpClient.readThreadLiveStatus(run.threadId);
        liveState = deriveLiveAgentRunState({
          thread: live.thread,
          recentRuns: live.recentRuns,
          pendingRequestIds: live.pendingRequestIds,
        });
      } catch (err) {
        if (!(err instanceof T3McpError)) {
          throw err;
        }
        liveState = "offline";
      }
    }
    liveState = await resolveUmbrellaRunState(deps, run, liveState);

    if (liveState !== run.state) {
      const updatedRun = await deps.store.updateAgentRunState(run.taskId, { state: liveState, now });
      if (updatedRun && deps.publishRealtime) {
        await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
      }
      if (updatedRun) {
        await afterRunStateChange(deps, run, updatedRun);
      }
    }

    if (isActiveAgentRunState(liveState)) {
      throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, run, liveState));
    }
  }
}

async function describeBusyRun(
  storage: StorageProvider,
  run: AgentRun,
  state: ActiveAgentRunState,
): Promise<T3WorkspaceBusySession> {
  const busyTask = await storage.getTask(run.taskId);
  const busyProject = (busyTask ? await storage.getProject(busyTask.projectId) : null) ?? undefined;
  const busyCode = busyTask ? taskCode(busyTask, busyProject) : undefined;
  return {
    threadId: run.threadId,
    state,
    taskId: run.taskId,
    ...(busyCode ? { taskCode: busyCode } : {}),
    ...(busyTask ? { title: busyTask.title } : {}),
    ...(run.link ? { link: run.link } : {}),
  };
}
