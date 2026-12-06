import {
  NotFoundError,
  type ResolvedRunSelection,
  resolveTaskRef,
  type RunLevel,
  type TaskRunProfile,
} from "@bitig/core";
import type { T3ServiceDeps } from "./deps";
import { resolveNextLevelUpForTask } from "./live-status";
import { resolveTaskLaunchRunSelection } from "./run-selection";

export async function resolveTaskRunProfileWithSelection(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskRef: string,
  options?: { readonly hostId?: string | undefined },
): Promise<{
  readonly profile: TaskRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly nextLevelUp?: RunLevel | undefined;
  readonly routerEnabled: boolean;
}> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    throw new NotFoundError("task", taskId);
  }
  const [profile, mapping, existingRun, routerSettings] = await Promise.all([
    deps.store.getTaskRunProfile(task.id),
    deps.store.getProjectMapping(task.projectId),
    deps.store.getAgentRunByTaskId(task.id).catch(() => undefined),
    deps.store.getAiRouterSettings().catch(() => undefined),
  ]);
  const targetHostId = options?.hostId ?? existingRun?.hostId ?? mapping?.hostId;
  const now = deps.now ? deps.now() : Date.now();
  const [resolved, nextLevel] = await Promise.all([
    resolveTaskLaunchRunSelection(deps, {
      taskId: task.id,
      projectId: task.projectId,
      hostId: targetHostId,
      now,
    }),
    resolveNextLevelUpForTask(deps, task.id, existingRun ?? null, targetHostId),
  ]);
  const routerEnabled = Boolean(
    routerSettings &&
      routerSettings.enabled &&
      routerSettings.baseUrl.trim().length > 0 &&
      routerSettings.model.trim().length > 0 &&
      routerSettings.hasToken,
  );
  return {
    profile: profile ?? null,
    resolved,
    ...(nextLevel ? { nextLevelUp: nextLevel } : {}),
    routerEnabled,
  };
}
