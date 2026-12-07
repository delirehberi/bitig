import { DEFAULT_HIERARCHY_MODE } from "../constants";
import { compareTasks } from "../entities";
import type { AgentRunChild } from "../run-profile";
import type { AgentRun } from "../t3";
import type { HierarchyMode, Project, Task } from "../types";
import { collectLegacyLinks, collectUmbrellaChildIds } from "./legacy-links";
import { computeProgressForChildren, type UmbrellaProgressSummary, type UmbrellaRunLookups } from "./progress";

export interface BuildUmbrellaIndexInput {
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly runs?: readonly AgentRun[] | undefined;
  readonly runChildren?: readonly AgentRunChild[] | undefined;
  readonly mode?: HierarchyMode | undefined;
}

export interface UmbrellaIndex {
  /** Ordered child tasks of `parentTaskId`, or `[]` when `parentTaskId` is not an umbrella task. */
  readonly childrenFor: (parentTaskId: string) => readonly Task[];
  /** Whether `taskId` is recognized as an umbrella task with at least one child task. */
  readonly isUmbrella: (taskId: string) => boolean;
  /** Progress counts for `parentTaskId`, or `undefined` when it is not an umbrella task. */
  readonly progressFor: (parentTaskId: string) => UmbrellaProgressSummary | undefined;
}

function runLookups(input: BuildUmbrellaIndexInput): UmbrellaRunLookups {
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const runByTaskId = new Map((input.runs ?? []).map((run) => [run.taskId, run]));
  const runChildByParent = new Map<string, Map<string, AgentRunChild>>();
  for (const row of input.runChildren ?? []) {
    if (!taskById.has(row.parentTaskId) || !taskById.has(row.childTaskId)) continue;
    const byChild = runChildByParent.get(row.parentTaskId) ?? new Map<string, AgentRunChild>();
    runChildByParent.set(row.parentTaskId, byChild.set(row.childTaskId, row));
  }
  return { taskById, runByTaskId, runChildByParent };
}

/** Containment from persisted same-project `parentId` links only. */
function explicitChildren(
  tasks: readonly Task[],
  taskById: ReadonlyMap<string, Task>,
): Map<string, Task[]> {
  const grouped = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parentId || task.parentId === task.id) continue;
    const parent = taskById.get(task.parentId);
    if (parent?.projectId !== task.projectId) continue;
    const list = grouped.get(parent.id) ?? [];
    list.push(task);
    grouped.set(parent.id, list);
  }
  return grouped;
}

function inferredChildren(input: BuildUmbrellaIndexInput): Map<string, Task[]> {
  const links = collectLegacyLinks(input, () => undefined);
  const grouped = new Map<string, Task[]>();
  for (const parent of input.tasks) {
    const children = collectUmbrellaChildIds(links, parent).flatMap((id) => links.taskById.get(id) ?? []);
    if (children.length > 0) grouped.set(parent.id, children);
  }
  return grouped;
}

/**
 * Resolves umbrella tasks and their children across a workspace.
 *
 * - In `"explicit"` mode (default, post-cutoff #BIT-193/#BIT-195), containment is determined strictly
 *   from persisted same-project `task.parentId` links; mentions, checklists, `dependsOn`, and run
 *   ancestry never create containment.
 * - In `"legacy"` mode, retains the pre-cutoff heuristic inference across `agent_run_children`,
 *   `agent_runs.parentTaskId`, `agent_runs.waitingForTaskId`, checklist/description mentions, and
 *   reverse `dependsOn` links.
 */
export function buildUmbrellaIndex(input: BuildUmbrellaIndexInput): UmbrellaIndex {
  const mode = input.mode ?? DEFAULT_HIERARCHY_MODE;
  const lookups = runLookups(input);
  const grouped =
    mode === "explicit" ? explicitChildren(input.tasks, lookups.taskById) : inferredChildren(input);

  const childrenByParent = new Map<string, readonly Task[]>();
  const progressByParent = new Map<string, UmbrellaProgressSummary>();
  for (const [parentId, list] of grouped) {
    const children = [...list].sort(compareTasks);
    childrenByParent.set(parentId, children);
    progressByParent.set(parentId, computeProgressForChildren(parentId, children, lookups));
  }

  return {
    childrenFor: (parentTaskId) => childrenByParent.get(parentTaskId) ?? [],
    isUmbrella: (taskId) => childrenByParent.has(taskId),
    progressFor: (parentTaskId) => progressByParent.get(parentTaskId),
  };
}
