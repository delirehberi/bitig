import { DEFAULT_RUN_LEVELS } from "@bitig/core";
import { registerHostFolder, unregisterHostFolder } from "../../t3/host-folders";
import {
  assertHierarchyMutationAllowed,
  getLegacyHierarchyInventory,
  reconcileUmbrellaAfterChildNeedsHumanResolved,
  resolveEffectiveHierarchyMode,
} from "../../t3/service";
import { buildHostFolderDeps, requireOrgOwner } from "../t3";
import { handBackFinishedTaskInBackground, handBackNeedsHumanTaskInBackground } from "../tasks";
import { requireRole, type McpRequest, type ToolHooks } from "./context";

type HostFolderHooks = Pick<
  ToolHooks,
  "registerProjectHostFolder" | "unregisterProjectHostFolder" | "listRunLevels"
>;

export function projectHooks({ c, t3Deps }: McpRequest): HostFolderHooks {
  return {
    registerProjectHostFolder: (input) => {
      requireOrgOwner(c);
      return registerHostFolder(
        buildHostFolderDeps(c),
        input.projectId,
        input.workspaceRoot,
        input.hostId,
      );
    },
    unregisterProjectHostFolder: (input) => {
      requireOrgOwner(c);
      return unregisterHostFolder(buildHostFolderDeps(c), input.projectId, {
        force: input.force,
      });
    },
    listRunLevels: async () => {
      requireRole(c, "viewer", "to list run levels");
      return await t3Deps.store.listRunLevels().catch(() => DEFAULT_RUN_LEVELS);
    },
  };
}

type TaskEventHooks = Pick<
  ToolHooks,
  "onTaskFinished" | "onTaskNeedsHuman" | "onTaskNeedsHumanResolved"
>;

export function taskEventHooks({ c, t3Deps, clientName }: McpRequest): TaskEventHooks {
  return {
    // Resumes an umbrella task's T3 session waiting on the finished task (#BIT-141, #BIT-189).
    onTaskFinished: (task) => handBackFinishedTaskInBackground(c, task.id),
    onTaskNeedsHuman: (task) => handBackNeedsHumanTaskInBackground(c, task.id),
    onTaskNeedsHumanResolved: (task) =>
      reconcileUmbrellaAfterChildNeedsHumanResolved(t3Deps, task.id, {
        actor: clientName() ?? "mcp",
      })
        .then(() => undefined)
        .catch((error: unknown) => {
          console.error("reconciling umbrella after MCP needsHuman resolved failed", {
            taskId: task.id,
            error,
          });
        }),
  };
}

type HierarchyHooks = Pick<
  ToolHooks,
  | "hierarchyMode"
  | "isLegacyHierarchyParent"
  | "getUmbrellaParentTaskId"
  | "assertHierarchyMutationAllowed"
  | "listLegacyHierarchyInventory"
>;

export function hierarchyHooks({ t3Deps }: McpRequest): HierarchyHooks {
  const runFor = (taskId: string) => t3Deps.store.getAgentRunByTaskId(taskId).catch(() => null);
  return {
    hierarchyMode: t3Deps.hierarchyMode,
    isLegacyHierarchyParent: async (parentTaskId) =>
      resolveEffectiveHierarchyMode(t3Deps, await runFor(parentTaskId)) === "legacy",
    getUmbrellaParentTaskId: async (taskId) => {
      const run = await runFor(taskId);
      if (!run?.parentTaskId) return undefined;
      return resolveEffectiveHierarchyMode(t3Deps, run) === "legacy" ? run.parentTaskId : undefined;
    },
    assertHierarchyMutationAllowed: (input) => assertHierarchyMutationAllowed(t3Deps, input),
    listLegacyHierarchyInventory: (input) => getLegacyHierarchyInventory(t3Deps, input),
  };
}
