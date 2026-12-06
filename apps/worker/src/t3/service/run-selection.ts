import { type ResolvedRunSelection, resolveRunSelection, type T3ModelSelectionOption } from "@bitig/core";
import type { T3ServiceDeps } from "./deps";

export async function resolveTaskLaunchRunSelection(
  deps: Pick<T3ServiceDeps, "store">,
  input: {
    taskId: string;
    projectId: string;
    hostId?: string | undefined;
    providerInstanceId?: string | undefined;
    model?: string | undefined;
    options?: readonly T3ModelSelectionOption[] | undefined;
    level?: string | undefined;
    now?: number | undefined;
  },
): Promise<ResolvedRunSelection> {
  const [profile, projectSettings, levels] = await Promise.all([
    deps.store.getTaskRunProfile(input.taskId),
    deps.store.getProjectRunSettings(input.projectId),
    deps.store.listRunLevels({
      hostId: input.hostId,
      ...(input.now !== undefined ? { now: input.now } : {}),
    }),
  ]);
  const explicit =
    input.model && input.model.trim().length > 0
      ? {
          ...(input.providerInstanceId ? { providerInstanceId: input.providerInstanceId } : {}),
          model: input.model,
          ...(input.options && input.options.length > 0
            ? { options: input.options.map((opt) => ({ id: opt.id, value: opt.value })) }
            : {}),
        }
      : undefined;
  return resolveRunSelection({
    explicit,
    explicitLevel: input.level,
    profile,
    projectDefaultLevel: projectSettings?.defaultRunLevel,
    levels,
  });
}
