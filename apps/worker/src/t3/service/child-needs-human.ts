import { type AgentRun, type AgentRunChild, isActiveAgentRunState, type Task } from "@bitig/core";
import { ignoreMissingT3Table } from "../provider-availability";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { currentTime, publishRunChild, type T3ServiceDeps } from "./deps";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

/** IDs of the umbrella's children, by explicit parent link or by a recorded child session. */
async function listOtherChildren(
  deps: T3ServiceDeps,
  parentTask: Task,
  excludedChildId: string,
): Promise<{ readonly ids: ReadonlySet<string>; readonly taskById: ReadonlyMap<string, Task> }> {
  const [projectTasks, runChildren] = await Promise.all([
    deps.storage.getTasks({ projectId: parentTask.projectId }),
    ignoreMissingT3Table(deps.store.listAgentRunChildren(parentTask.id), []),
  ]);
  const ids = new Set([
    ...projectTasks.filter((task) => task.parentId === parentTask.id).map((task) => task.id),
    ...runChildren.map((row) => row.childTaskId),
  ]);
  ids.delete(parentTask.id);
  ids.delete(excludedChildId);
  return { ids, taskById: new Map(projectTasks.map((task) => [task.id, task])) };
}

/** Whether the run waits on an approval gate or an interactive T3 question. */
function runWaitsOnPerson(run: AgentRun | undefined): boolean {
  return run?.awaitingApproval !== undefined || run?.state === "waiting_for_approval";
}

function readRun(deps: T3ServiceDeps, taskId: string): Promise<AgentRun | undefined> {
  return ignoreMissingT3Table(deps.store.getAgentRunByTaskId(taskId), undefined);
}

async function hasOtherOpenChildNeedingHuman(
  deps: T3ServiceDeps,
  parentTask: Task,
  resolvedChildId: string,
): Promise<boolean> {
  const { ids, taskById } = await listOtherChildren(deps, parentTask, resolvedChildId);
  for (const siblingId of ids) {
    const sibling = taskById.get(siblingId) ?? (await deps.storage.getTask(siblingId));
    if (!sibling || FINISHED_TASK_STATUSES.has(sibling.status)) continue;
    if (sibling.needsHuman !== undefined) return true;
    if (runWaitsOnPerson(await readRun(deps, sibling.id))) return true;
  }
  return false;
}

/** A child that no longer needs a person, with everything that links it to umbrella tasks. */
interface ResolvedChild {
  readonly id: string;
  readonly task: Task | null;
  readonly run: AgentRun | undefined;
  /** `agent_run_children` rows by umbrella task ID; umbrella tasks linked in another way have no row. */
  readonly rowByParentId: ReadonlyMap<string, AgentRunChild | undefined>;
}

/** Loads the child, or resolves `undefined` when it still needs a person. */
async function loadResolvedChild(deps: T3ServiceDeps, id: string): Promise<ResolvedChild | undefined> {
  const [task, run, rows] = await Promise.all([
    deps.storage.getTask(id),
    readRun(deps, id),
    ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(id), []),
  ]);
  if (task && !FINISHED_TASK_STATUSES.has(task.status) && task.needsHuman !== undefined) return undefined;

  const rowByParentId = new Map<string, AgentRunChild | undefined>(rows.map((row) => [row.parentTaskId, row]));
  for (const parentId of [run?.parentTaskId, task?.parentId]) {
    if (parentId && !rowByParentId.has(parentId)) rowByParentId.set(parentId, undefined);
  }
  rowByParentId.delete(id);
  return { id, task, run, rowByParentId };
}

function isWorkingAgain({ task, run }: ResolvedChild): boolean {
  if (!task || FINISHED_TASK_STATUSES.has(task.status)) return false;
  return run !== undefined && isActiveAgentRunState(run.state) && !runWaitsOnPerson(run);
}

/** Whether the umbrella run can wait on its child again instead of staying idle. */
function canWaitAgain(parentRun: AgentRun): boolean {
  if (parentRun.state === "waiting_subagent") return true;
  return parentRun.state === "finished" && !parentRun.pauseRequested && parentRun.awaitingApproval === undefined;
}

/** Marks the child as running again under its umbrella run. Resolves to whether it did. */
async function restoreRunningChild(
  deps: T3ServiceDeps,
  child: ResolvedChild,
  parentRun: AgentRun | undefined,
  now: number,
): Promise<boolean> {
  if (!parentRun || !isWorkingAgain(child)) return false;
  const parentTaskId = parentRun.taskId;
  if (child.rowByParentId.get(parentTaskId)?.state !== "needs_human") return false;
  const waitAgain = canWaitAgain(parentRun);
  if (!waitAgain && parentRun.state !== "working") return false;

  const restored = await deps.store.updateAgentRunChild(parentTaskId, child.id, {
    state: "running",
    finishedAt: null,
    now,
  });
  await publishRunChild(deps, restored);
  if (waitAgain) await syncParentWaitingSubagentState(deps, parentTaskId, now);
  return true;
}

/** An umbrella task in another project only counts when a child session links the two. */
function isLinkedParent(child: ResolvedChild, parentTask: Task): boolean {
  if (child.rowByParentId.get(parentTask.id) || child.run?.parentTaskId === parentTask.id) return true;
  return !child.task || child.task.projectId === parentTask.projectId;
}

/** Reconciles one umbrella task, then its own umbrella tasks when it stopped asking for a person. */
async function reconcileParent(
  deps: T3ServiceDeps,
  child: ResolvedChild,
  parentTaskId: string,
  context: { readonly actor: string; readonly now: number; readonly visited: Set<string> },
): Promise<{ clearedParentIds: string[]; restoredParentIds: string[] }> {
  const [parentTask, parentRun] = await Promise.all([
    deps.storage.getTask(parentTaskId),
    readRun(deps, parentTaskId),
  ]);
  if (!parentTask || FINISHED_TASK_STATUSES.has(parentTask.status) || !isLinkedParent(child, parentTask)) {
    return { clearedParentIds: [], restoredParentIds: [] };
  }

  const restored = await restoreRunningChild(deps, child, parentRun, context.now);
  const restoredParentIds = restored ? [parentTaskId] : [];
  const nothingToClear =
    parentTask.needsHuman === undefined ||
    runWaitsOnPerson(parentRun) ||
    (await hasOtherOpenChildNeedingHuman(deps, parentTask, child.id));
  if (nothingToClear) return { clearedParentIds: [], restoredParentIds };

  await deps.storage.updateTask(parentTask.id, { needsHuman: null }, { actor: context.actor });
  const nested = await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, parentTask.id, context);
  return {
    clearedParentIds: [parentTask.id, ...nested.clearedParentIds],
    restoredParentIds: [...restoredParentIds, ...nested.restoredParentIds],
  };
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
  options: {
    actor?: string | undefined;
    now?: number | undefined;
    visited?: Set<string> | undefined;
  } = {},
): Promise<{ clearedParentIds: string[]; restoredParentIds: string[] }> {
  const { visited = new Set<string>(), actor = T3_BITIG_COMMENT_AUTHOR, now = currentTime(deps) } = options;
  const clearedParentIds: string[] = [];
  const restoredParentIds: string[] = [];
  if (visited.has(childTaskId)) return { clearedParentIds, restoredParentIds };
  visited.add(childTaskId);

  const child = await loadResolvedChild(deps, childTaskId);
  if (!child) return { clearedParentIds, restoredParentIds };
  for (const parentTaskId of child.rowByParentId.keys()) {
    const reconciled = await reconcileParent(deps, child, parentTaskId, { actor, now, visited });
    clearedParentIds.push(...reconciled.clearedParentIds);
    restoredParentIds.push(...reconciled.restoredParentIds);
  }
  return { clearedParentIds, restoredParentIds };
}
