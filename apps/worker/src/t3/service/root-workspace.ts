import {
  type ActiveAgentRunState,
  type AgentRun,
  type AgentRunState,
  isActiveAgentRunState,
  type StorageProvider,
  T3WorkspaceBusyError,
  type T3WorkspaceBusySession,
  taskCode,
} from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { T3McpError } from "../client/errors";
import { sameHostId, type T3ServiceDeps } from "./deps";
import { isQueuedThreadId } from "./queue-payloads";
import { storeRunState } from "./run-state";
import { listedThreadState, liveThreadState } from "./thread-state";
import { resolveUmbrellaRunState } from "./umbrella-run-state";

/** The root checkout of one T3 project on one host, as a launch would use it. */
export interface RootWorkspace {
  readonly hostId: string | undefined;
  readonly t3ProjectId: string;
  /** Tasks whose runs never block the launch: the launched task and its umbrella task. */
  readonly ignoredTaskIds: readonly (string | undefined)[];
}

async function listActiveRootRuns(deps: T3ServiceDeps, workspace: RootWorkspace): Promise<AgentRun[]> {
  return (await deps.store.listAgentRuns()).filter(
    (run) =>
      sameHostId(run.hostId, workspace.hostId) &&
      run.t3ProjectId === workspace.t3ProjectId &&
      run.workspaceStrategy === "root" &&
      !workspace.ignoredTaskIds.includes(run.taskId) &&
      isActiveAgentRunState(run.state),
  );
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

export async function assertRootWorkspaceFreeOffline(deps: T3ServiceDeps, workspace: RootWorkspace): Promise<void> {
  const busyRun = (await listActiveRootRuns(deps, workspace))[0];
  if (busyRun && isActiveAgentRunState(busyRun.state)) {
    throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, busyRun, busyRun.state));
  }
}

/** The state T3 reports for a thread, or `offline` when T3 cannot read it. */
async function readThreadState(mcpClient: T3McpClient, threadId: string): Promise<AgentRunState> {
  try {
    return liveThreadState(await mcpClient.readThreadLiveStatus(threadId));
  } catch (err) {
    if (!(err instanceof T3McpError)) throw err;
    return "offline";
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
  workspace: RootWorkspace,
  now: number,
): Promise<void> {
  const candidates = await listActiveRootRuns(deps, workspace);
  if (candidates.length === 0) return;

  const queuedRun = candidates.find((run) => isQueuedThreadId(run.threadId));
  if (queuedRun) {
    throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, queuedRun, "queued"));
  }

  // A T3McpError here propagates: the host is unreachable, so the launch could not succeed either.
  const listed = await mcpClient.listThreads({
    allProjects: false,
    projectId: workspace.t3ProjectId,
    includeSubagents: false,
    limit: ROOT_WORKSPACE_THREAD_LIST_LIMIT,
  });
  const listedById = new Map(listed.map((thread) => [thread.threadId, thread]));

  for (const run of candidates) {
    const listedThread = listedById.get(run.threadId);
    const threadState = listedThread
      ? listedThreadState(listedThread)
      : await readThreadState(mcpClient, run.threadId);
    const liveState = await resolveUmbrellaRunState(deps, run, threadState);
    await storeRunState(deps, run, liveState, now);
    if (isActiveAgentRunState(liveState)) {
      throw new T3WorkspaceBusyError(await describeBusyRun(deps.storage, run, liveState));
    }
  }
}
