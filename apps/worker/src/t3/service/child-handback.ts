import type { AgentRun, Task } from "@bitig/core";
import { ignoreMissingT3Table } from "../provider-availability";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";
import { type ChildTransition, transitionChildAndMaybeResumeUmbrella } from "./umbrella-resume";

async function listWaitingParentIdsForChild(deps: T3ServiceDeps, childTaskId: string): Promise<string[]> {
  const [parentRows, waitingRuns] = await Promise.all([
    deps.store.listAgentRunParentsForChild(childTaskId),
    deps.store.listAgentRunsWaitingFor(childTaskId),
  ]);
  return [...new Set([...parentRows.map((row) => row.parentTaskId), ...waitingRuns.map((run) => run.taskId)])];
}

/** Ends the child under each umbrella task. Resolves to how many umbrella sessions resumed. */
async function transitionUnderParents(
  deps: T3ServiceDeps,
  parentIds: readonly string[],
  transition: Omit<ChildTransition, "parentTaskId">,
): Promise<number> {
  let resumed = 0;
  for (const parentTaskId of parentIds) {
    if (await transitionChildAndMaybeResumeUmbrella(deps, { ...transition, parentTaskId })) resumed += 1;
  }
  return resumed;
}

/** Stops umbrella tasks from asking for a person because of a child that is finished now. */
async function resolveFinishedChildNeedsHuman(deps: T3ServiceDeps, child: Task): Promise<void> {
  const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(child.id), []);
  if (child.needsHuman === undefined && !parentRows.some((row) => row.state === "needs_human")) return;
  try {
    await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, child.id, {
      actor: child.completedBy ?? child.updatedBy ?? T3_BITIG_COMMENT_AUTHOR,
    });
  } catch (error) {
    console.error("reconciling umbrella after completed needsHuman child failed", {
      taskId: child.id,
      error,
    });
  }
}

/**
 * Hands a finished child task back to the umbrella sessions waiting on it (#BIT-141, #BIT-189):
 * transitions the child in `agent_run_children` to `done` and, once every running child in the
 * umbrella's batch has ended, records their results on the umbrella task, sends them to its T3
 * thread, and moves its run back to `working`.
 */
export async function handBackCompletedChildTask(deps: T3ServiceDeps, childTaskId: string): Promise<number> {
  const child = await deps.storage.getTask(childTaskId);
  if (!child || !FINISHED_TASK_STATUSES.has(child.status)) return 0;
  await resolveFinishedChildNeedsHuman(deps, child);

  if (!deps.encryptionKey) return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, child.id);
  return transitionUnderParents(deps, parentIds, { childTaskId: child.id, endState: "done" });
}

/**
 * Marks a child task that set `needsHuman` as ended (`needs_human`) in `agent_run_children` (#BIT-189).
 * Running siblings continue unaffected; once every child of the batch has ended, the umbrella is
 * resumed with all children's results.
 */
export async function handBackNeedsHumanChildTask(deps: T3ServiceDeps, childTaskId: string): Promise<number> {
  if (!deps.encryptionKey) return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, childTaskId);
  if (parentIds.length === 0) return 0;
  const child = await deps.storage.getTask(childTaskId);
  if (!child?.needsHuman) return 0;
  return transitionUnderParents(deps, parentIds, {
    childTaskId: child.id,
    endState: "needs_human",
    stopReason: child.needsHuman,
  });
}

/**
 * Tells the umbrella sessions waiting on a child task that the child's session failed or stopped
 * before the task was done (#BIT-141, #BIT-189), so they do not wait forever. A child task that is
 * finished after all is handed back as completed instead; one with `needsHuman` set is recorded as
 * `needs_human`.
 */
export async function handBackEndedChildRun(
  deps: T3ServiceDeps,
  childRun: AgentRun,
  stopReason?: string,
): Promise<number> {
  if (!deps.encryptionKey) return 0;
  // Re-read the latest stored run so a child that failed over or paused (`limited`) concurrently is
  // never handed back to its umbrella as failed (#BIT-300).
  const { taskId, state } = (await deps.store.getAgentRunByTaskId(childRun.taskId)) ?? childRun;
  if (state !== "failed" && state !== "stopped") return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, taskId);
  if (parentIds.length === 0) return 0;
  const child = await deps.storage.getTask(taskId);
  if (!child) return 0;
  if (FINISHED_TASK_STATUSES.has(child.status)) {
    return handBackCompletedChildTask(deps, child.id);
  }
  if (child.needsHuman && state === "stopped") {
    return handBackNeedsHumanChildTask(deps, child.id);
  }
  return transitionUnderParents(deps, parentIds, { childTaskId: child.id, endState: state, stopReason });
}
