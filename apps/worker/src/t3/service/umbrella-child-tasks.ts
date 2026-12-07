import { buildMentionIndex, buildUmbrellaIndex, compareTasks, type Task } from "@bitig/core";
import type { UmbrellaData } from "./umbrella-data";

/** The umbrella tasks above this one, and the tasks that share one of them. */
function findRelatives(data: UmbrellaData): {
  readonly parents: ReadonlySet<string>;
  readonly siblings: ReadonlySet<string>;
} {
  const { parentTask: self, parentRun, parentRows, tasks, projects, runs, runChildren } = data;
  const index = buildUmbrellaIndex({ tasks, projects, runs, runChildren, mode: "legacy" });
  const parents = new Set(parentRows.map((row) => row.parentTaskId));
  if (parentRun?.parentTaskId) parents.add(parentRun.parentTaskId);
  const siblings = new Set<string>();
  for (const candidate of tasks) {
    if (candidate.id === self.id) continue;
    const childIds = index.childrenFor(candidate.id).map((child) => child.id);
    if (!childIds.includes(self.id)) continue;
    parents.add(candidate.id);
    for (const childId of childIds) {
      if (childId !== self.id) siblings.add(childId);
    }
  }
  return { parents, siblings };
}

/** Before `parentId` existed, children were recorded launches, mentioned tasks and tasks that depend on the umbrella. */
function listLegacyChildTasks(data: UmbrellaData): Task[] {
  const { parentTask, parentComments, tasks, projects, childRowByTaskId, runByTaskId } = data;
  const { parents, siblings } = findRelatives(data);
  const ownDependencies = new Set(parentTask.dependsOn);
  const { mentions } = buildMentionIndex(tasks, projects).linksFor(parentTask, parentComments);
  const mentionedIds = new Set(mentions.map((mention) => mention.id).filter((id) => !ownDependencies.has(id)));

  return tasks.filter(({ id, dependsOn }) => {
    if (id === parentTask.id) return false;
    const launchedFrom = runByTaskId.get(id)?.parentTaskId;
    if (childRowByTaskId.has(id) || launchedFrom === parentTask.id) return true;
    if (parents.has(id) || siblings.has(id)) return false;
    if (mentionedIds.has(id)) return true;
    const wasLaunchedByParent = parents.has(launchedFrom ?? "");
    return !wasLaunchedByParent && new Set(dependsOn).has(parentTask.id);
  });
}

/** All child tasks under the umbrella (finished, active, or waiting), in task order. */
export function listChildTasks(data: UmbrellaData): Task[] {
  const { parentTask, tasks, hierarchyMode } = data;
  const children =
    hierarchyMode === "explicit"
      ? tasks.filter(
          (task) =>
            task.id !== parentTask.id && task.parentId === parentTask.id && task.projectId === parentTask.projectId,
        )
      : listLegacyChildTasks(data);
  return children.sort(compareTasks);
}
