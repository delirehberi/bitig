import { isFinishedPlanTask, type TaskLookup } from "./classify";
import type { WorkQueuePlanItem, WorkQueuePlanTask } from "./model";

export interface DependencyGraph {
  /** Unfinished dependency references per eligible task id. */
  readonly blockersById: ReadonlyMap<string, readonly string[]>;
  readonly eligibleIds: ReadonlySet<string>;
  readonly cyclicIds: ReadonlySet<string>;
  /** The queued task that carries `reference`: itself, or its outermost listed parent. */
  readonly ownerId: (reference: string) => string | undefined;
}

function isSchedulable(entry: WorkQueuePlanItem): boolean {
  return entry.classification === "ready" || entry.classification === "needs_approval";
}

function queueOwner(lookup: TaskLookup, task: WorkQueuePlanTask): WorkQueuePlanTask {
  let owner = task;
  const visited = new Set<string>();
  while (owner.parentId && !visited.has(owner.id)) {
    visited.add(owner.id);
    const parent = lookup.resolve(owner.parentId);
    if (!parent || !lookup.listed.has(parent.code.toUpperCase())) break;
    owner = parent;
  }
  return owner;
}

function unfinishedBlockers(lookup: TaskLookup, task: WorkQueuePlanTask): string[] {
  const references = new Set([...(task.dependsOn ?? []), ...(task.blockedBy ?? [])]);
  return [...references].filter((reference) => {
    const blocker = lookup.resolve(reference);
    return !blocker || !isFinishedPlanTask(blocker);
  });
}

function findCycles(graph: Omit<DependencyGraph, "cyclicIds">): Set<string> {
  const reaches = (current: string, target: string, visited: Set<string>): boolean => {
    if (visited.has(current)) return false;
    visited.add(current);
    return (graph.blockersById.get(current) ?? []).some((reference) => {
      const dependency = graph.ownerId(reference);
      if (dependency === target) return true;
      return dependency !== undefined && graph.eligibleIds.has(dependency) && reaches(dependency, target, visited);
    });
  };
  return new Set([...graph.eligibleIds].filter((id) => reaches(id, id, new Set())));
}

/** Drops, until nothing changes, tasks waiting on something that will not be queued. */
function pruneStranded(
  eligibleIds: Set<string>,
  waitsOutside: (id: string) => boolean,
): void {
  let removed = true;
  while (removed) {
    removed = false;
    for (const id of eligibleIds) {
      if (!waitsOutside(id)) continue;
      eligibleIds.delete(id);
      removed = true;
    }
  }
}

export function buildDependencyGraph(
  items: readonly WorkQueuePlanItem[],
  lookup: TaskLookup,
): DependencyGraph {
  const tasks = items.filter(isSchedulable).flatMap((entry) => entry.task ?? []);
  const eligibleIds = new Set(tasks.map((task) => task.id));
  const blockersById = new Map<string, readonly string[]>(
    tasks.map((task) => [task.id, unfinishedBlockers(lookup, task)]),
  );
  const ownerId = (reference: string): string | undefined => {
    const task = lookup.resolve(reference);
    return task ? queueOwner(lookup, task).id : undefined;
  };
  const cyclicIds = findCycles({ blockersById, eligibleIds, ownerId });
  for (const id of cyclicIds) eligibleIds.delete(id);
  pruneStranded(eligibleIds, (id) =>
    (blockersById.get(id) ?? []).some((reference) => !eligibleIds.has(ownerId(reference) ?? "")),
  );
  return { blockersById, eligibleIds, cyclicIds, ownerId };
}

/** Rewrites a schedulable item's classification according to what it depends on. */
export function applyDependencies(
  entry: WorkQueuePlanItem,
  graph: DependencyGraph,
  lookup: TaskLookup,
): WorkQueuePlanItem {
  if (!entry.task || !isSchedulable(entry)) return entry;
  const blockers = graph.blockersById.get(entry.task.id) ?? [];
  if (graph.cyclicIds.has(entry.task.id)) {
    return { ...entry, classification: "dependency_cycle", related: blockers.map(lookup.label) };
  }
  const outside = blockers.filter((reference) => !graph.eligibleIds.has(graph.ownerId(reference) ?? ""));
  if (outside.length) {
    return { ...entry, classification: "waits_on_unqueued_task", related: outside.map(lookup.label) };
  }
  if (entry.classification === "needs_approval" || !blockers.length) return entry;
  return { ...entry, classification: "after_queued_task", related: blockers.map(lookup.label) };
}
