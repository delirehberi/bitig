/**
 * Run level and run profile lookups behind the task tools, with an in-memory fallback
 * for servers whose host provides no run profile callbacks.
 */
import {
  DEFAULT_RUN_LEVELS,
  TaskRunProfileSchema,
  ValidationError,
  canOverwriteRunProfile,
  resolveRunSelection,
  type ResolvedRunSelection,
  type RunLevel,
  type StorageProvider,
  type TaskRunProfile,
} from "@bitig/core";
import type { z } from "zod";
import type { RegisterBitigToolsOptions } from "../options";
import type { AgentRunProfileInputSchema } from "./schemas";

export interface RunProfileState {
  readonly profile: TaskRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly nextLevelUp?: RunLevel | undefined;
}

export type AgentRunProfileInput = z.output<typeof AgentRunProfileInputSchema>;

export interface RunProfileDeps {
  readonly storage: StorageProvider;
  readonly options: RegisterBitigToolsOptions | undefined;
}

/** Who a profile change is attributed to, and the tool it came from (for error messages). */
export interface RunProfileAttribution {
  readonly actor: string;
  readonly context: string;
}

const PROFILE_FIELDS = ["level", "effort", "selection", "touches", "parallelSafe", "reason"] as const;

const fallbackRunProfilesByStorage = new WeakMap<StorageProvider, Map<string, TaskRunProfile>>();

function fallbackProfiles(storage: StorageProvider): Map<string, TaskRunProfile> {
  let map = fallbackRunProfilesByStorage.get(storage);
  if (!map) {
    map = new Map<string, TaskRunProfile>();
    fallbackRunProfilesByStorage.set(storage, map);
  }
  return map;
}

export async function getRunLevels({ options }: RunProfileDeps): Promise<readonly RunLevel[]> {
  return options?.listRunLevels ? await options.listRunLevels() : DEFAULT_RUN_LEVELS;
}

export async function assertValidRunLevelKey(
  deps: RunProfileDeps,
  levelKey: string | null | undefined,
  context: string,
): Promise<void> {
  if (!levelKey) return;
  const levels = await getRunLevels(deps);
  if (levels.some((l) => l.key === levelKey)) return;
  throw new ValidationError(context, [
    {
      code: "custom",
      path: ["level"],
      message: `Unknown run level "${levelKey}". Valid keys: ${levels.map((l) => l.key).join(", ") || "none"}.`,
      input: levelKey,
    },
  ]);
}

export async function getRunProfileAndResolved(deps: RunProfileDeps, taskId: string): Promise<RunProfileState> {
  const { storage, options } = deps;
  const resolver = options?.getTaskRunProfileWithSelection ?? options?.resolveTaskRunProfile;
  if (resolver) return await resolver(taskId);
  const profile = fallbackProfiles(storage).get(taskId) ?? null;
  const resolved = resolveRunSelection({ profile, levels: await getRunLevels(deps) });
  return { profile, resolved };
}

/** The input's value for each profile field, or the existing profile's value where the input leaves it out. */
function mergeRunProfile(input: AgentRunProfileInput, existing: TaskRunProfile | undefined): TaskRunProfile {
  const merged = Object.fromEntries(
    PROFILE_FIELDS.flatMap((field) => {
      const value = input[field] ?? existing?.[field];
      return value === undefined ? [] : [[field, value]];
    }),
  );
  return TaskRunProfileSchema.parse({ ...merged, source: "agent" });
}

export async function saveRunProfileForTask(
  deps: RunProfileDeps,
  taskId: string,
  input: AgentRunProfileInput,
  { actor, context }: RunProfileAttribution,
): Promise<TaskRunProfile | null> {
  const { storage, options } = deps;
  await assertValidRunLevelKey(deps, input.level, context);
  if (options?.saveTaskRunProfile) {
    return await options.saveTaskRunProfile({
      taskId,
      level: input.level,
      effort: input.effort,
      selection: input.selection,
      touches: input.touches,
      parallelSafe: input.parallelSafe,
      reason: input.reason,
      source: "agent",
      actor,
    });
  }
  const profiles = fallbackProfiles(storage);
  const existing = profiles.get(taskId);
  if (existing && !canOverwriteRunProfile(existing, "agent")) return existing;
  const next = mergeRunProfile(input, existing);
  profiles.set(taskId, next);
  return next;
}
