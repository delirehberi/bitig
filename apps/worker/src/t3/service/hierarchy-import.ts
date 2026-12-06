import {
  assertTaskContainment,
  type ImportedHierarchyEdge,
  type ImportHierarchyInput,
  ImportHierarchyInputSchema,
  type ImportHierarchyResponse,
  type OperationOptions,
  type RejectedHierarchyEdge,
  type Task,
  taskCode,
  ValidationError,
} from "@bitig/core";
import { omitFalsy } from "../records";
import type { T3ServiceDeps } from "./deps";
import { assertHierarchyMutationAllowed } from "./hierarchy";

type HierarchyEdge = ImportHierarchyInput["edges"][number];

/** An edge that cannot be imported; the message is shown to the person who confirmed it. */
class RejectedEdgeError extends Error {}

function rejectionReason(err: unknown, fallback: string): string {
  if (err instanceof ValidationError) return err.issues[0]?.message ?? err.message;
  return err instanceof Error ? err.message : fallback;
}

function assertNoParent(child: Task): void {
  if (child.parentId === undefined) return;
  throw new RejectedEdgeError(`Task ${child.id} already has an explicit parentId (${child.parentId}).`);
}

async function assertCanMoveUnder(
  deps: Pick<T3ServiceDeps, "store">,
  child: Task,
  parent: Task,
  tasks: Iterable<Task>,
): Promise<void> {
  try {
    await assertHierarchyMutationAllowed(deps, { action: "reparent", taskId: child.id });
  } catch (err) {
    throw new RejectedEdgeError(rejectionReason(err, "Active delegation prevents reparenting this task."));
  }
  try {
    assertTaskContainment({ ...child, parentId: parent.id }, tasks, "importHierarchy");
  } catch (err) {
    throw new RejectedEdgeError(rejectionReason(err, "Containment validation failed."));
  }
}

/**
 * Revalidates against the latest stored state immediately before writing, so concurrent mutations
 * cannot bypass acyclicity, same-project, or existing parentId protection.
 */
async function requireLatestParent(
  deps: Pick<T3ServiceDeps, "storage">,
  { childTaskId, parentTaskId }: HierarchyEdge,
): Promise<Task> {
  const [child, parent] = await Promise.all([
    deps.storage.getTask(childTaskId),
    deps.storage.getTask(parentTaskId),
  ]);
  if (!child) throw new RejectedEdgeError(`Child task ${childTaskId} no longer exists.`);
  if (!parent) throw new RejectedEdgeError(`Parent task ${parentTaskId} no longer exists.`);
  assertNoParent(child);
  if (child.projectId !== parent.projectId) {
    throw new RejectedEdgeError(`Parent task ${parentTaskId} must belong to the same project.`);
  }
  return parent;
}

/** Writes one edge and updates `tasksById`. Throws `RejectedEdgeError` when the edge is not allowed. */
async function importEdge(
  deps: Pick<T3ServiceDeps, "store" | "storage">,
  edge: HierarchyEdge,
  tasksById: Map<string, Task>,
  options: OperationOptions | undefined,
): Promise<{ readonly child: Task; readonly parent: Task }> {
  const child = tasksById.get(edge.childTaskId);
  const knownParent = tasksById.get(edge.parentTaskId);
  if (!child) throw new RejectedEdgeError(`Child task ${edge.childTaskId} not found.`);
  if (!knownParent) throw new RejectedEdgeError(`Parent task ${edge.parentTaskId} not found.`);
  assertNoParent(child);
  await assertCanMoveUnder(deps, child, knownParent, tasksById.values());

  const parent = await requireLatestParent(deps, edge);
  try {
    const updated = await deps.storage.updateTask(child.id, { parentId: parent.id }, options);
    tasksById.set(updated.id, updated);
    return { child: updated, parent };
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    throw new RejectedEdgeError(err.issues[0]?.message ?? err.message);
  }
}

/**
 * Persists human-confirmed legacy parent-child links into `task.parentId`, revalidating
 * existence, non-overwrite, same-project, acyclicity, and active-delegation guards per edge (#BIT-195).
 */
export async function importExplicitHierarchy(
  deps: Pick<T3ServiceDeps, "store" | "storage">,
  input: ImportHierarchyInput,
  options?: OperationOptions,
): Promise<ImportHierarchyResponse> {
  const { edges } = ImportHierarchyInputSchema.parse(input);
  const [allTasks, allProjects] = await Promise.all([
    deps.storage.getTasks(),
    deps.storage.getProjects(),
  ]);
  const projectById = new Map(allProjects.map((project) => [project.id, project]));
  const codeOf = (task: Task) => taskCode(task, projectById.get(task.projectId));
  const tasksById = new Map(allTasks.map((task) => [task.id, task]));
  const seenChildren = new Set<string>();
  const imported: ImportedHierarchyEdge[] = [];
  const rejected: RejectedHierarchyEdge[] = [];

  for (const edge of edges) {
    try {
      if (seenChildren.has(edge.childTaskId)) throw new RejectedEdgeError("Duplicate child task in import batch.");
      seenChildren.add(edge.childTaskId);
      const { child, parent } = await importEdge(deps, edge, tasksById, options);
      imported.push({
        childTaskId: child.id,
        parentTaskId: parent.id,
        ...omitFalsy({ childCode: codeOf(child), parentCode: codeOf(parent) }),
      });
    } catch (err) {
      if (!(err instanceof RejectedEdgeError)) throw err;
      rejected.push({ childTaskId: edge.childTaskId, parentTaskId: edge.parentTaskId, reason: err.message });
    }
  }

  return { imported, rejected };
}
