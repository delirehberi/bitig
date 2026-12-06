import {
  NotFoundError,
  type ResolvedRunSelection,
  resolveTaskRef,
  type RunLevel,
  type TaskRunProfile,
} from "@bitig/core";
import { currentTime, type T3ServiceDeps } from "./deps";
import { resolveTaskLaunchRunSelection } from "./run-selection";
import { resolveNextLevelUpForTask } from "./next-steps";
import { isAiRouterConfigured } from "../router/settings";
import { omitFalsy } from "../records";

export async function resolveTaskRunProfileWithSelection(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskRef: string,
  { hostId }: { readonly hostId?: string | undefined } = {},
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
  const targetHostId = hostId ?? existingRun?.hostId ?? mapping?.hostId;
  const now = currentTime(deps);
  const [resolved, nextLevel] = await Promise.all([
    resolveTaskLaunchRunSelection(deps, {
      taskId: task.id,
      projectId: task.projectId,
      hostId: targetHostId,
      now,
    }),
    resolveNextLevelUpForTask(deps, task.id, existingRun ?? null, { hostId: targetHostId }),
  ]);
  return {
    profile: profile ?? null,
    resolved,
    ...omitFalsy({ nextLevelUp: nextLevel }),
    routerEnabled: routerSettings !== undefined && isAiRouterConfigured(routerSettings),
  };
}
