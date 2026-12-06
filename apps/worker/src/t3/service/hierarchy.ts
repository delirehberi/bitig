import {
  type AgentRun,
  assertTaskContainment,
  buildLegacyHierarchyInventory,
  DEFAULT_HIERARCHY_MODE,
  type HierarchyMode,
  type ImportedHierarchyEdge,
  type ImportHierarchyInput,
  ImportHierarchyInputSchema,
  type ImportHierarchyResponse,
  isActiveAgentRunState,
  type LegacyHierarchyInventoryResponse,
  type OperationOptions,
  type RejectedHierarchyEdge,
  type Task,
  taskCode,
  ValidationError,
} from "@bitig/core";
import { ignoreMissingT3Table } from "../provider-availability";
import type { T3ServiceDeps } from "./deps";

/**
 * Resolves the effective hierarchy semantics for an operation (#BIT-195):
 * - When `HIERARCHY_MODE` is `"legacy"` (pre-cutoff or rollback), returns `"legacy"`.
 * - When an in-flight run (like an active legacy umbrella) was started in `"legacy"` mode
 *   (or before `hierarchyMode` existed), keeps that active run in `"legacy"` mode until it ends.
 * - Otherwise uses `deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE` (`"explicit"`).
 */
export function resolveEffectiveHierarchyMode(
  deps: Pick<T3ServiceDeps, "hierarchyMode">,
  activeRun?: AgentRun | null,
): HierarchyMode {
  const configured = deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE;
  if (configured === "legacy") {
    return "legacy";
  }
  if (activeRun && isActiveAgentRunState(activeRun.state) && (activeRun.hierarchyMode ?? "legacy") === "legacy") {
    return "legacy";
  }
  return configured;
}

/**
 * Rejects hierarchy mutations (`reparent` or `delete`) that would disrupt an active delegation run (#BIT-195).
 */
export async function assertHierarchyMutationAllowed(
  deps: Pick<T3ServiceDeps, "store">,
  input: {
    readonly action: "reparent" | "delete";
    readonly taskId: string;
  },
): Promise<void> {
  const [taskRun, parentLinks, waitingParents] = await Promise.all([
    ignoreMissingT3Table(deps.store.getAgentRunByTaskId(input.taskId), undefined),
    ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(input.taskId), []),
    ignoreMissingT3Table(deps.store.listAgentRunsWaitingFor(input.taskId), []),
  ]);

  const hasActiveChildDelegation =
    Boolean(taskRun && isActiveAgentRunState(taskRun.state) && taskRun.parentTaskId) ||
    parentLinks.some((row) => row.state === "running") ||
    waitingParents.some((run) => isActiveAgentRunState(run.state));

  if (hasActiveChildDelegation) {
    throw new ValidationError(input.action === "reparent" ? "updateTask" : "deleteTask", [
      {
        code: "custom",
        path: [input.action === "reparent" ? "parentId" : "id"],
        message:
          input.action === "reparent"
            ? `Cannot change parentId of task ${input.taskId} while it has an active delegation run.`
            : `Cannot delete task ${input.taskId} while it has an active delegation run.`,
        input: input.taskId,
      },
    ]);
  }

  if (input.action === "delete") {
    const [childRows, allRuns] = await Promise.all([
      ignoreMissingT3Table(deps.store.listAgentRunChildren(input.taskId), []),
      ignoreMissingT3Table(deps.store.listAgentRuns(), []),
    ]);
    const hasActiveUmbrellaDelegation =
      taskRun?.state === "waiting_subagent" ||
      childRows.some((row) => row.state === "running") ||
      allRuns.some((run) => run.parentTaskId === input.taskId && isActiveAgentRunState(run.state));

    if (hasActiveUmbrellaDelegation) {
      throw new ValidationError("deleteTask", [
        {
          code: "custom",
          path: ["id"],
          message: `Cannot delete umbrella task ${input.taskId} while it has an active child delegation run.`,
          input: input.taskId,
        },
      ]);
    }
  }
}

/**
 * Produces a read-only inventory of legacy inferred parent-child links with provenance and conflicts (#BIT-195).
 */
export async function getLegacyHierarchyInventory(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "hierarchyMode">,
  options?: { readonly projectId?: string | undefined },
): Promise<LegacyHierarchyInventoryResponse> {
  const [tasks, projects, runs, runChildren] = await Promise.all([
    deps.storage.getTasks(),
    deps.storage.getProjects(),
    ignoreMissingT3Table(deps.store.listAgentRuns(), []),
    ignoreMissingT3Table(deps.store.listAllAgentRunChildren(), []),
  ]);
  return buildLegacyHierarchyInventory({
    tasks,
    projects,
    runs,
    runChildren,
    hierarchyMode: deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
    ...(options?.projectId ? { projectId: options.projectId } : {}),
  });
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
  const parsed = ImportHierarchyInputSchema.parse(input);
  const [allTasks, allProjects] = await Promise.all([
    deps.storage.getTasks(),
    deps.storage.getProjects(),
  ]);
  const projectById = new Map(allProjects.map((p) => [p.id, p]));
  const workingTasks = new Map(allTasks.map((t) => [t.id, t]));
  const seenChildren = new Set<string>();
  const imported: ImportedHierarchyEdge[] = [];
  const rejected: RejectedHierarchyEdge[] = [];

  for (const edge of parsed.edges) {
    const { childTaskId, parentTaskId } = edge;
    if (seenChildren.has(childTaskId)) {
      rejected.push({
        childTaskId,
        parentTaskId,
        reason: "Duplicate child task in import batch.",
      });
      continue;
    }
    seenChildren.add(childTaskId);

    const child = workingTasks.get(childTaskId);
    const parent = workingTasks.get(parentTaskId);
    if (!child) {
      rejected.push({ childTaskId, parentTaskId, reason: `Child task ${childTaskId} not found.` });
      continue;
    }
    if (!parent) {
      rejected.push({ childTaskId, parentTaskId, reason: `Parent task ${parentTaskId} not found.` });
      continue;
    }
    if (child.parentId !== undefined) {
      rejected.push({
        childTaskId,
        parentTaskId,
        reason: `Task ${childTaskId} already has an explicit parentId (${child.parentId}).`,
      });
      continue;
    }

    try {
      await assertHierarchyMutationAllowed(deps, { action: "reparent", taskId: child.id });
    } catch (err) {
      const reason =
        err instanceof ValidationError
          ? (err.issues[0]?.message ?? err.message)
          : err instanceof Error
            ? err.message
            : "Active delegation prevents reparenting this task.";
      rejected.push({ childTaskId, parentTaskId, reason });
      continue;
    }

    const candidate: Task = { ...child, parentId: parent.id };
    try {
      assertTaskContainment(candidate, workingTasks.values(), "importHierarchy");
    } catch (err) {
      const reason =
        err instanceof ValidationError
          ? (err.issues[0]?.message ?? err.message)
          : err instanceof Error
            ? err.message
            : "Containment validation failed.";
      rejected.push({ childTaskId, parentTaskId, reason });
      continue;
    }

    // Revalidate against latest stored state immediately before writing so concurrent mutations
    // cannot bypass acyclicity, same-project, or existing parentId protection.
    const [latestChild, latestParent] = await Promise.all([
      deps.storage.getTask(child.id),
      deps.storage.getTask(parent.id),
    ]);
    if (!latestChild) {
      rejected.push({ childTaskId, parentTaskId, reason: `Child task ${childTaskId} no longer exists.` });
      continue;
    }
    if (!latestParent) {
      rejected.push({ childTaskId, parentTaskId, reason: `Parent task ${parentTaskId} no longer exists.` });
      continue;
    }
    if (latestChild.parentId !== undefined) {
      rejected.push({
        childTaskId,
        parentTaskId,
        reason: `Task ${childTaskId} already has an explicit parentId (${latestChild.parentId}).`,
      });
      continue;
    }
    if (latestChild.projectId !== latestParent.projectId) {
      rejected.push({
        childTaskId,
        parentTaskId,
        reason: `Parent task ${parentTaskId} must belong to the same project.`,
      });
      continue;
    }

    try {
      const updated = await deps.storage.updateTask(
        child.id,
        { parentId: latestParent.id },
        options,
      );
      workingTasks.set(updated.id, updated);
      const childCode = taskCode(updated, projectById.get(updated.projectId));
      const parentCode = taskCode(latestParent, projectById.get(latestParent.projectId));
      imported.push({
        childTaskId: updated.id,
        parentTaskId: latestParent.id,
        ...(childCode ? { childCode } : {}),
        ...(parentCode ? { parentCode } : {}),
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        rejected.push({
          childTaskId,
          parentTaskId,
          reason: err.issues[0]?.message ?? err.message,
        });
        continue;
      }
      throw err;
    }
  }

  return { imported, rejected };
}
