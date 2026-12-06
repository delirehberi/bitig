import {
  type AgentRun,
  buildLegacyHierarchyInventory,
  DEFAULT_HIERARCHY_MODE,
  type HierarchyMode,
  isActiveAgentRunState,
  type LegacyHierarchyInventoryResponse,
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

async function assertNoActiveChildren(
  deps: Pick<T3ServiceDeps, "store">,
  taskId: string,
  taskRun: AgentRun | undefined,
): Promise<void> {
  const [childRows, allRuns] = await Promise.all([
    ignoreMissingT3Table(deps.store.listAgentRunChildren(taskId), []),
    ignoreMissingT3Table(deps.store.listAgentRuns(), []),
  ]);
  const hasActiveUmbrellaDelegation =
    taskRun?.state === "waiting_subagent" ||
    childRows.some((row) => row.state === "running") ||
    allRuns.some((run) => run.parentTaskId === taskId && isActiveAgentRunState(run.state));
  if (!hasActiveUmbrellaDelegation) return;
  throw new ValidationError("deleteTask", [
    {
      code: "custom",
      path: ["id"],
      message: `Cannot delete umbrella task ${taskId} while it has an active child delegation run.`,
      input: taskId,
    },
  ]);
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

  if (input.action === "delete") await assertNoActiveChildren(deps, input.taskId, taskRun);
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
