import {
  type AgentRunChild,
  type AgentRunState,
  formatT3PendingQuestionsNeedsHuman,
  isActiveAgentRunState,
  type T3PendingQuestion,
  type Task,
} from "@bitig/core";
import { ignoreMissingT3Table } from "../provider-availability";
import { recordRunMilestones } from "../run-milestones";
import { handBackNeedsHumanChildTask } from "./child-handback";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-forward";
import { publishRunChild, type T3ServiceDeps } from "./deps";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

async function hasOtherOpenChildNeedingHuman(
  deps: T3ServiceDeps,
  parentTask: Task,
  resolvedChildId: string,
): Promise<boolean> {
  const [projectTasks, runChildren] = await Promise.all([
    deps.storage.getTasks({ projectId: parentTask.projectId }),
    ignoreMissingT3Table(deps.store.listAgentRunChildren(parentTask.id), []),
  ]);
  const childIds = new Set<string>();
  const taskById = new Map<string, Task>();
  for (const task of projectTasks) {
    taskById.set(task.id, task);
    if (task.parentId === parentTask.id && task.id !== parentTask.id) {
      childIds.add(task.id);
    }
  }
  for (const row of runChildren) {
    if (row.childTaskId !== parentTask.id) {
      childIds.add(row.childTaskId);
    }
  }
  childIds.delete(resolvedChildId);

  for (const siblingId of childIds) {
    const sibling = taskById.get(siblingId) ?? (await deps.storage.getTask(siblingId));
    if (!sibling || FINISHED_TASK_STATUSES.has(sibling.status)) continue;
    if (sibling.needsHuman !== undefined) return true;
    const siblingRun = await ignoreMissingT3Table(deps.store.getAgentRunByTaskId(sibling.id), undefined);
    if (siblingRun?.awaitingApproval !== undefined || siblingRun?.state === "waiting_for_approval") {
      return true;
    }
  }
  return false;
}

/**
 * Reconciles umbrella parent task(s) when a child task's `needsHuman` is resolved or the child is
 * finished (#BIT-337):
 * - Restores any `"needs_human"` row in `agent_run_children` back to `"running"` when the child's
 *   session is active again, and restores an idle (`finished`) or `waiting_subagent` umbrella run
 *   to `waiting_subagent` so it waits on the resumed child again.
 * - Clears `needsHuman` on an open umbrella parent once no other open child still needs a person
 *   (and the umbrella itself does not wait on its own approval gate or T3 interactive question).
 * - Propagates up nested umbrella ancestors without cycling.
 */
export async function reconcileUmbrellaAfterChildNeedsHumanResolved(
  deps: T3ServiceDeps,
  childTaskId: string,
  options?: {
    actor?: string | undefined;
    now?: number | undefined;
    visited?: Set<string> | undefined;
  },
): Promise<{ clearedParentIds: string[]; restoredParentIds: string[] }> {
  const visited = options?.visited ?? new Set<string>();
  if (visited.has(childTaskId)) {
    return { clearedParentIds: [], restoredParentIds: [] };
  }
  visited.add(childTaskId);

  const now = options?.now ?? (deps.now ? deps.now() : Date.now());
  const actor = options?.actor ?? T3_BITIG_COMMENT_AUTHOR;
  const [child, childRun, parentRows] = await Promise.all([
    deps.storage.getTask(childTaskId),
    ignoreMissingT3Table(deps.store.getAgentRunByTaskId(childTaskId), undefined),
    ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(childTaskId), []),
  ]);

  const childFinished = !child || FINISHED_TASK_STATUSES.has(child.status);
  if (!childFinished && child.needsHuman !== undefined) {
    return { clearedParentIds: [], restoredParentIds: [] };
  }

  const parentRowByParentId = new Map<string, AgentRunChild>();
  const parentIds = new Set<string>();
  for (const row of parentRows) {
    if (row.parentTaskId !== childTaskId) {
      parentRowByParentId.set(row.parentTaskId, row);
      parentIds.add(row.parentTaskId);
    }
  }
  if (childRun?.parentTaskId && childRun.parentTaskId !== childTaskId) {
    parentIds.add(childRun.parentTaskId);
  }
  if (child?.parentId && child.parentId !== childTaskId) {
    parentIds.add(child.parentId);
  }
  if (parentIds.size === 0) {
    return { clearedParentIds: [], restoredParentIds: [] };
  }

  const childActive =
    !childFinished &&
    childRun !== undefined &&
    isActiveAgentRunState(childRun.state) &&
    childRun.state !== "waiting_for_approval" &&
    childRun.awaitingApproval === undefined;

  const clearedParentIds: string[] = [];
  const restoredParentIds: string[] = [];

  for (const parentTaskId of parentIds) {
    const [parentTask, parentRun] = await Promise.all([
      deps.storage.getTask(parentTaskId),
      ignoreMissingT3Table(deps.store.getAgentRunByTaskId(parentTaskId), undefined),
    ]);
    if (!parentTask || FINISHED_TASK_STATUSES.has(parentTask.status)) continue;

    const parentRow = parentRowByParentId.get(parentTaskId);
    const linkedByRun = parentRow !== undefined || childRun?.parentTaskId === parentTaskId;
    if (!linkedByRun && child && parentTask.projectId !== child.projectId) continue;

    if (childActive && parentRow?.state === "needs_human") {
      const canSyncWaiting =
        parentRun?.state === "waiting_subagent" ||
        (parentRun?.state === "finished" &&
          !parentRun.pauseRequested &&
          parentRun.awaitingApproval === undefined);
      const canRestoreChildRow = canSyncWaiting || parentRun?.state === "working";
      if (canRestoreChildRow) {
        const restored = await deps.store.updateAgentRunChild(parentTaskId, childTaskId, {
          state: "running",
          finishedAt: null,
          now,
        });
        await publishRunChild(deps, restored);
        if (canSyncWaiting) {
          await syncParentWaitingSubagentState(deps, parentTaskId, now);
        }
        restoredParentIds.push(parentTaskId);
      }
    }

    const parentHasOwnGate =
      parentRun?.awaitingApproval !== undefined || parentRun?.state === "waiting_for_approval";
    if (parentTask.needsHuman !== undefined && !parentHasOwnGate) {
      const otherChildNeedsHuman = await hasOtherOpenChildNeedingHuman(deps, parentTask, childTaskId);
      if (!otherChildNeedsHuman) {
        await deps.storage.updateTask(parentTask.id, { needsHuman: null }, { actor });
        clearedParentIds.push(parentTask.id);
        const nested = await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, parentTask.id, {
          actor,
          now,
          visited,
        });
        clearedParentIds.push(...nested.clearedParentIds);
        restoredParentIds.push(...nested.restoredParentIds);
      }
    }
  }

  return { clearedParentIds, restoredParentIds };
}

/**
 * Syncs interactive T3 pending questions into `task.needsHuman` so Bitig surfaces them on the
 * board, in Needs you, in realtime/notifications, in work queues, and in umbrella batches without
 * anyone opening the task (#BIT-255). Only sets `needsHuman` when T3 returns interactive questions
 * (leaving non-question approval prompts untouched), and only auto-clears `needsHuman` on an
 * external T3 resume (`waiting_for_approval` -> `working`) when Bitig itself authored it.
 */
export async function syncPendingRequestNeedsHuman(
  deps: T3ServiceDeps,
  input: {
    taskId: string;
    previousState: AgentRunState;
    nextState: AgentRunState;
    pendingQuestions?: readonly T3PendingQuestion[] | undefined;
    existingTask?: Task | undefined;
    now: number;
  },
): Promise<{ task?: Task | undefined; changed: boolean }> {
  const task = input.existingTask ?? (await deps.storage.getTask(input.taskId));
  if (!task || FINISHED_TASK_STATUSES.has(task.status)) {
    return { task: task ?? undefined, changed: false };
  }

  if (input.nextState === "waiting_for_approval") {
    const formatted = formatT3PendingQuestionsNeedsHuman(input.pendingQuestions ?? []);
    if (!formatted || task.needsHuman === formatted) {
      return { task, changed: false };
    }
    const updatedTask = await deps.storage.updateTask(
      task.id,
      { needsHuman: formatted },
      { actor: T3_BITIG_COMMENT_AUTHOR },
    );
    try {
      await handBackNeedsHumanChildTask(deps, updatedTask.id);
    } catch (error) {
      console.error("handing a child task with a T3 pending question back to its umbrella failed", {
        taskId: updatedTask.id,
        error,
      });
    }
    await recordRunMilestones(deps, updatedTask.id, [{ kind: "question", question: formatted }]);
    return { task: updatedTask, changed: true };
  }

  if (
    input.previousState === "waiting_for_approval" &&
    input.nextState === "working" &&
    task.needsHuman !== undefined &&
    task.updatedBy === T3_BITIG_COMMENT_AUTHOR
  ) {
    const updatedTask = await deps.storage.updateTask(
      task.id,
      { needsHuman: null },
      { actor: T3_BITIG_COMMENT_AUTHOR },
    );
    try {
      await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, updatedTask.id, {
        actor: T3_BITIG_COMMENT_AUTHOR,
        now: input.now,
      });
    } catch (error) {
      console.error("reconciling umbrella after external pending request answer failed", {
        taskId: updatedTask.id,
        error,
      });
    }
    return { task: updatedTask, changed: true };
  }

  return { task, changed: false };
}
