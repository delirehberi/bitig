import {
  type AgentRun,
  type AgentRunChild,
  DEFAULT_MAX_PARALLEL_CHILDREN,
  type HierarchyMode,
  isActiveAgentRunState,
  NotFoundError,
  type ParallelBatchCandidate,
  pickParallelBatch,
  resolveTaskRef,
  type RunningParallelTask,
  type StorageProvider,
  type Task,
  taskCode,
  type UmbrellaLaunchReadiness,
} from "@bitig/core";
import { makeValidationIssue, publishRun, type T3ServiceDeps } from "./deps";
import { resolveEffectiveHierarchyMode } from "./hierarchy";
import {
  claimChildEnd,
  ENDED_CHILD_RUN_STATES,
  endedChildState,
  FINISHED_TASK_STATUSES,
} from "./child-state";

export interface UmbrellaParent {
  readonly task: Task;
  readonly run: AgentRun;
  /** Ticket code, or ID when the task has none. */
  readonly label: string;
  readonly effectiveMode: HierarchyMode;
}

export async function labelTask(storage: StorageProvider, task: Task): Promise<string> {
  const project = await storage.getProject(task.projectId);
  return taskCode(task, project ?? undefined) ?? task.id;
}

/**
 * Synchronizes an umbrella task run's `waiting_subagent` state and `waitingForTaskId` pointer
 * from its currently `"running"` rows in `agent_run_children` (#BIT-189).
 */
export async function syncParentWaitingSubagentState(
  deps: T3ServiceDeps,
  parentTaskId: string,
  now: number,
): Promise<AgentRun | undefined> {
  const children = await deps.store.listAgentRunChildren(parentTaskId);
  const firstRunning = children.find((child) => child.state === "running");
  if (!firstRunning) {
    return await deps.store.getAgentRunByTaskId(parentTaskId);
  }
  const waitingRun = await deps.store.setAgentRunWaitingFor(parentTaskId, {
    childTaskId: firstRunning.childTaskId,
    now,
  });
  await publishRun(deps, waitingRun);
  return waitingRun;
}

/** Mirrors a legacy `waitingForTaskId` of the umbrella run into `agent_run_children`. */
async function listChildRows(deps: T3ServiceDeps, parentTaskId: string, now: number): Promise<AgentRunChild[]> {
  const children = await deps.store.listAgentRunChildren(parentTaskId);
  const parentRun = await deps.store.getAgentRunByTaskId(parentTaskId);
  const waitingForTaskId = parentRun?.waitingForTaskId;
  if (!waitingForTaskId || children.some((child) => child.childTaskId === waitingForTaskId)) {
    return children;
  }
  const legacyChild = await deps.storage.getTask(waitingForTaskId);
  if (!legacyChild) return children;
  await deps.store.addAgentRunChild({
    parentTaskId,
    childTaskId: legacyChild.id,
    state: "running",
    startedAt: Date.parse(parentRun.updatedAt) || now,
  });
  return deps.store.listAgentRunChildren(parentTaskId);
}

/** The running child as a parallel-gate entry, or `undefined` after ending a stale row. */
async function reconcileRunningChild(
  deps: T3ServiceDeps,
  row: AgentRunChild,
  now: number,
): Promise<RunningParallelTask | undefined> {
  const [task, run] = await Promise.all([
    deps.storage.getTask(row.childTaskId),
    deps.store.getAgentRunByTaskId(row.childTaskId),
  ]);
  if (!task) {
    await deps.store.removeAgentRunChild(row.parentTaskId, row.childTaskId);
    return undefined;
  }
  const endState = endedChildState(task, run) ?? (run ? undefined : "stopped");
  if (endState) {
    await claimChildEnd(deps, row, { state: endState, run, now });
    return undefined;
  }
  if (!run || !isActiveAgentRunState(run.state)) return undefined;
  const [code, profile] = await Promise.all([
    labelTask(deps.storage, task),
    deps.store.getTaskRunProfile(task.id),
  ]);
  return { id: task.id, code, touches: profile?.touches, parallelSafe: profile?.parallelSafe };
}

/**
 * Reconciles any stale `"running"` rows in `agent_run_children` for `parentTaskId` and returns
 * the active running children with their declared `touches` and `parallelSafe` flags (#BIT-189).
 */
export async function listActiveRunningChildren(
  deps: T3ServiceDeps,
  parentTaskId: string,
  now = Date.now(),
): Promise<RunningParallelTask[]> {
  const running: RunningParallelTask[] = [];
  for (const row of await listChildRows(deps, parentTaskId, now)) {
    if (row.state !== "running") continue;
    const child = await reconcileRunningChild(deps, row, now);
    if (child) running.push(child);
  }
  return running;
}

/**
 * Enforces the server-side parallel batch gate when launching a child task under an umbrella (#BIT-189):
 * - Under the project's `maxParallelChildren` (default 3).
 * - No path overlap with a running sibling using `pickParallelBatch` rules.
 * - A task with no declared `touches`, `parallelSafe === false`, or touching a serial path only runs alone.
 */
export async function assertChildLaunchParallelGate(
  deps: T3ServiceDeps,
  parent: UmbrellaParent,
  child: { readonly task: Task; readonly code: string | undefined },
  now: number,
): Promise<void> {
  const [running, projectSettings, profile] = await Promise.all([
    listActiveRunningChildren(deps, parent.task.id, now),
    deps.store.getProjectRunSettings(child.task.projectId),
    deps.store.getTaskRunProfile(child.task.id),
  ]);
  const candidate: ParallelBatchCandidate = {
    id: child.task.id,
    code: child.code ?? child.task.id,
    pendingApproval: Boolean(child.task.pendingApproval),
    blockedBy: [],
    profile,
  };
  const batch = pickParallelBatch([candidate], {
    running,
    cap: projectSettings?.maxParallelChildren ?? DEFAULT_MAX_PARALLEL_CHILDREN,
    serialPaths: projectSettings?.serialPaths ?? [],
  });
  const skip = batch.skipped[0];
  if (skip) {
    const details =
      skip.blockingTask && !skip.message.includes(skip.blockingTask)
        ? `${skip.message} (blocked by ${skip.blockingTask}).`
        : skip.message;
    makeValidationIssue("parentTaskId", details);
  }
}

function getUmbrellaParentGitReadinessIssue(run: AgentRun, label: string): string | undefined {
  const missing = (["branch", "headSha", "worktreePath"] as const).filter((field) => !run[field]?.trim());
  if (missing.length > 0) {
    return `Umbrella task ${label} must report its git metadata (${missing.join(", ")}) via report_t3_git_metadata before starting child tasks, so each child worktree can branch from the umbrella's worktree.`;
  }
  if (run.dirty === true || run.uncommittedChanges === true) {
    return `Umbrella task ${label} has uncommitted tracked changes in its worktree. Commit your work and report clean git metadata (dirty: false) via report_t3_git_metadata before starting child tasks.`;
  }
  return undefined;
}

/** Whether the umbrella task can start child sessions, or why not. */
export function getUmbrellaLaunchReadiness(
  task: Task,
  run: AgentRun | undefined,
  label: string,
): UmbrellaLaunchReadiness {
  if (FINISHED_TASK_STATUSES.has(task.status)) {
    return {
      ready: false,
      reason: `Umbrella task ${label} is already ${task.status} and cannot launch child sessions.`,
    };
  }
  if (!run) return { ready: false, reason: `Umbrella task ${label} has no T3 session.` };
  if (ENDED_CHILD_RUN_STATES.has(run.state)) {
    return {
      ready: false,
      reason: `Umbrella task ${label}'s T3 session is ${run.state}; only an active umbrella session can start child tasks.`,
    };
  }
  const gitIssue = getUmbrellaParentGitReadinessIssue(run, label);
  return gitIssue ? { ready: false, reason: gitIssue } : { ready: true };
}

/**
 * Verifies that an umbrella task's T3 session has reported its integration branch, head commit,
 * and worktree path, and that it has no uncommitted tracked changes (#BIT-190).
 */
function assertUmbrellaParentGitReady(run: AgentRun, label: string): void {
  const issue = getUmbrellaParentGitReadinessIssue(run, label);
  if (issue) {
    makeValidationIssue("parentTaskId", issue);
  }
}

/**
 * Resolves the umbrella task a child session is started from (#BIT-141, #BIT-189, #BIT-190).
 * Refused when it is the task itself, has no T3 session to resume, has not reported clean git
 * metadata (`branch`, `headSha`, `worktreePath`), or when the child already has an active session
 * of its own.
 */
export async function requireUmbrellaParent(deps: T3ServiceDeps, child: Task, parentRef: string): Promise<UmbrellaParent> {
  const parentId = await resolveTaskRef(deps.storage, parentRef);
  const parentTask = await deps.storage.getTask(parentId);
  if (!parentTask) {
    throw new NotFoundError("task", parentId);
  }
  if (parentTask.id === child.id) {
    makeValidationIssue("parentTaskId", "A task cannot be its own umbrella task.");
  }
  const label = await labelTask(deps.storage, parentTask);
  const run = await deps.store.getAgentRunByTaskId(parentTask.id);
  if (!run) {
    makeValidationIssue(
      "parentTaskId",
      `Umbrella task ${label} has no T3 session, so Bitig cannot resume it when the child task is done. Start ${label} in T3 first.`,
    );
  }
  assertUmbrellaParentGitReady(run, label);
  const effectiveMode = resolveEffectiveHierarchyMode(deps, run);
  if (effectiveMode === "explicit") {
    if (parentTask.projectId !== child.projectId) {
      makeValidationIssue(
        "parentTaskId",
        `Child task must belong to the same project as umbrella task ${label}.`,
      );
    }
    if (child.parentId !== parentTask.id) {
      makeValidationIssue(
        "parentTaskId",
        `Task ${child.id} must have parentId set to umbrella task ${label} before launching as a child session.`,
      );
    }
  }
  const childRun = await deps.store.getAgentRunByTaskId(child.id);
  if (childRun && isActiveAgentRunState(childRun.state)) {
    makeValidationIssue(
      "taskId",
      `This task already has an active T3 session (${childRun.state.replaceAll("_", " ")}). Wait for it instead of starting another one.`,
    );
  }
  return { task: parentTask, run, label, effectiveMode };
}
