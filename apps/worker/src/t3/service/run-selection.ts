import {
  type ResolvedRunSelection,
  resolveRunSelection,
  type RunSelectionSource,
  type T3ModelSelectionOption,
} from "@bitig/core";
import type { T3ServiceDeps } from "./deps";
import { omitFalsy } from "../records";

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
    /** The assigned role's default run level (#BIT-231); applies only when the task has no profile level. */
    roleDefaultLevel?: string | undefined;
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
    roleDefaultLevel: input.roleDefaultLevel,
    projectDefaultLevel: projectSettings?.defaultRunLevel,
    levels,
  });
}

/** The model a launch runs on and how it was chosen, in the shape a queued launch stores. */
export interface LaunchSelection {
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  options?: readonly T3ModelSelectionOption[] | undefined;
  modelSource?: RunSelectionSource | undefined;
  levelKey?: string | undefined;
  skippedReason?: string | undefined;
}

export function toLaunchSelection({
  selection,
  source,
  levelKey,
  skippedReason,
}: ResolvedRunSelection): LaunchSelection {
  return {
    ...omitFalsy({
      providerInstanceId: selection?.providerInstanceId.trim(),
      model: selection?.model.trim(),
    }),
    options: selection?.options?.length ? [...selection.options] : undefined,
    modelSource: source,
    levelKey,
    skippedReason,
  };
}

/** The model columns of an agent run. A provider without a model is not stored. */
export function launchSelectionColumns(selection: LaunchSelection) {
  const { providerInstanceId, model, options, modelSource, levelKey, skippedReason } = selection;
  return {
    model,
    providerInstanceId: model ? providerInstanceId : undefined,
    modelOptions: options,
    modelSource,
    levelKey,
    skippedReason,
  };
}
