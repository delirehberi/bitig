import {
  type AgentRun,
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
} from "@bitig/core";
import { childPausedMidTask, ENDED_CHILD_RUN_STATES, FINISHED_TASK_STATUSES } from "./child-state";
import { makeValidationIssue, publishRunChild, type T3ServiceDeps } from "./deps";
import { resolveEffectiveHierarchyMode } from "./hierarchy";

interface UmbrellaParent {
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
  if (waitingRun && deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: waitingRun }).catch(() => undefined);
  }
  return waitingRun;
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
  let children = await deps.store.listAgentRunChildren(parentTaskId);
  const parentRun = await deps.store.getAgentRunByTaskId(parentTaskId);
  if (
    parentRun?.waitingForTaskId &&
    !children.some((c) => c.childTaskId === parentRun.waitingForTaskId)
  ) {
    const legacyChild = await deps.storage.getTask(parentRun.waitingForTaskId);
    if (legacyChild) {
      await deps.store.addAgentRunChild({
        parentTaskId,
        childTaskId: legacyChild.id,
        state: "running",
        startedAt: Date.parse(parentRun.updatedAt) || now,
      });
      children = await deps.store.listAgentRunChildren(parentTaskId);
    }
  }

  const running: RunningParallelTask[] = [];
  for (const row of children) {
    if (row.state !== "running") continue;
    const [childTask, childRun] = await Promise.all([
      deps.storage.getTask(row.childTaskId),
      deps.store.getAgentRunByTaskId(row.childTaskId),
    ]);
    if (!childTask) {
      await deps.store.removeAgentRunChild(parentTaskId, row.childTaskId);
      continue;
    }
    if (FINISHED_TASK_STATUSES.has(childTask.status)) {
      const claimed = await deps.store.claimAgentRunChild(parentTaskId, row.childTaskId, {
        state: "done",
        branch: childRun?.branch ?? row.branch ?? null,
        headSha: childRun?.headSha ?? row.headSha ?? null,
        now,
      });
      await publishRunChild(deps, claimed);
      continue;
    }
    if (childTask.needsHuman || childPausedMidTask(childTask, childRun)) {
      const claimed = await deps.store.claimAgentRunChild(parentTaskId, row.childTaskId, {
        state: "needs_human",
        branch: childRun?.branch ?? row.branch ?? null,
        headSha: childRun?.headSha ?? row.headSha ?? null,
        now,
      });
      await publishRunChild(deps, claimed);
      continue;
    }
    if (!childRun || ENDED_CHILD_RUN_STATES.has(childRun.state)) {
      const claimed = await deps.store.claimAgentRunChild(parentTaskId, row.childTaskId, {
        state: childRun?.state === "failed" ? "failed" : "stopped",
        branch: childRun?.branch ?? row.branch ?? null,
        headSha: childRun?.headSha ?? row.headSha ?? null,
        now,
      });
      await publishRunChild(deps, claimed);
      continue;
    }
    if (!isActiveAgentRunState(childRun.state)) {
      continue;
    }
    const [code, profile] = await Promise.all([
      labelTask(deps.storage, childTask),
      deps.store.getTaskRunProfile(childTask.id),
    ]);
    running.push({
      id: childTask.id,
      code,
      touches: profile?.touches,
      parallelSafe: profile?.parallelSafe,
    });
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
  child: Task,
  childCode: string | undefined,
  now: number,
): Promise<void> {
  const [running, projectSettings, profile] = await Promise.all([
    listActiveRunningChildren(deps, parent.task.id, now),
    deps.store.getProjectRunSettings(child.projectId),
    deps.store.getTaskRunProfile(child.id),
  ]);
  const candidate: ParallelBatchCandidate = {
    id: child.id,
    code: childCode ?? child.id,
    pendingApproval: Boolean(child.pendingApproval),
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

export function getUmbrellaParentGitReadinessIssue(run: AgentRun, label: string): string | undefined {
  const hasBranch = typeof run.branch === "string" && run.branch.trim().length > 0;
  const hasHeadSha = typeof run.headSha === "string" && run.headSha.trim().length > 0;
  const hasWorktreePath = typeof run.worktreePath === "string" && run.worktreePath.trim().length > 0;
  if (!hasBranch || !hasHeadSha || !hasWorktreePath) {
    const missing: string[] = [];
    if (!hasBranch) missing.push("branch");
    if (!hasHeadSha) missing.push("headSha");
    if (!hasWorktreePath) missing.push("worktreePath");
    return `Umbrella task ${label} must report its git metadata (${missing.join(", ")}) via report_t3_git_metadata before starting child tasks, so each child worktree can branch from the umbrella's worktree.`;
  }
  if (run.dirty === true || run.uncommittedChanges === true) {
    return `Umbrella task ${label} has uncommitted tracked changes in its worktree. Commit your work and report clean git metadata (dirty: false) via report_t3_git_metadata before starting child tasks.`;
  }
  return undefined;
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
