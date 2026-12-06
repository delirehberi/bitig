import { type Task, taskCode } from "@bitig/core";
import { omitFalsy } from "../records";
import { currentTime, type T3ServiceDeps } from "./deps";
import { resolveEffectiveHierarchyMode } from "./hierarchy";
import { labelTask, listActiveRunningChildren } from "./umbrella-parent";

const indexById = <T extends { readonly id: string }>(items: readonly T[]): ReadonlyMap<string, T> =>
  new Map(items.map((item) => [item.id, item]));

const indexByTaskId = <T extends { readonly taskId: string }>(items: readonly T[]): ReadonlyMap<string, T> =>
  new Map(items.map((item) => [item.taskId, item]));

/** Everything needed to list an umbrella task's children and pick the ones that can start. */
export type UmbrellaData = Awaited<ReturnType<typeof loadUmbrellaData>>;

export async function loadUmbrellaData(
  deps: T3ServiceDeps,
  parentTask: Task,
  options: { readonly hostId?: string | undefined },
) {
  const { storage, store } = deps;
  const now = currentTime(deps);
  const [parentLabel, parentRun, mapping, running] = await Promise.all([
    labelTask(storage, parentTask),
    store.getAgentRunByTaskId(parentTask.id),
    store.getProjectMapping(parentTask.projectId),
    listActiveRunningChildren(deps, parentTask.id, now),
  ]);
  const hostId = options.hostId ?? parentRun?.hostId ?? mapping?.hostId;
  const [tasks, projects, parentComments, settings, childRows, parentRows, runs, runChildren, profiles, levels] =
    await Promise.all([
      storage.getTasks(),
      storage.getProjects(),
      storage.getComments(parentTask.id),
      store.getProjectRunSettings(parentTask.projectId),
      store.listAgentRunChildren(parentTask.id),
      store.listAgentRunParentsForChild(parentTask.id),
      store.listAgentRuns(),
      store.listAllAgentRunChildren(),
      store.listTaskRunProfiles(),
      store.listRunLevels({ ...omitFalsy({ hostId }), now }),
    ]);
  return {
    parentTask,
    parentLabel,
    parentRun,
    parentComments,
    /** Rows of the umbrella tasks this task is itself a child of. */
    parentRows,
    hierarchyMode: resolveEffectiveHierarchyMode(deps, parentRun),
    /** Children with an active session, as the parallel gate sees them. */
    running,
    tasks,
    projects,
    runs,
    runChildren,
    levels,
    settings,
    taskById: indexById(tasks),
    projectById: indexById(projects),
    runByTaskId: indexByTaskId(runs),
    profileByTaskId: indexByTaskId(profiles),
    childRowByTaskId: new Map(childRows.map((row) => [row.childTaskId, row])),
  };
}

export function codeOf({ projectById }: Pick<UmbrellaData, "projectById">, task: Task): string | undefined {
  return taskCode(task, projectById.get(task.projectId));
}
