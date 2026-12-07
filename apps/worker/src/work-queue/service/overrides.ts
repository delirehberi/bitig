import { clock, customIssue } from "./common";
import type { WorkQueueActor, WorkQueueRunOverride, WorkQueueServiceDeps } from "./types";

export async function assertOverrideLevelsExist(
  deps: WorkQueueServiceDeps,
  overrides: readonly WorkQueueRunOverride[],
): Promise<void> {
  const requested = overrides.flatMap((override) => (override.level === undefined ? [] : [override.level]));
  if (requested.length === 0) return;
  const known = new Set((await deps.t3.store.listRunLevels({ now: clock(deps) })).map((level) => level.key));
  const missing = requested.find((level) => !known.has(level));
  if (missing !== undefined) {
    throw customIssue("workQueue", "overrides", `Run level "${missing}" does not exist in this organisation.`);
  }
}

/**
 * Saves a person's level, model or effort choice as a `manual` profile. A new
 * level replaces what the old one implied: the stored model override and effort
 * are cleared unless the same override sets them, so the level takes effect.
 */
export async function saveRunOverride(
  deps: WorkQueueServiceDeps,
  taskId: string,
  override: WorkQueueRunOverride,
  actor: WorkQueueActor,
): Promise<void> {
  const changesLevel = override.level !== undefined;
  await deps.t3.store.saveTaskRunProfile({
    taskId,
    ...(changesLevel ? { level: override.level, effort: null, selection: null } : {}),
    ...(override.effort !== undefined ? { effort: override.effort } : {}),
    ...(override.selection !== undefined ? { selection: override.selection } : {}),
    source: "manual",
    updatedBy: actor.id,
    now: clock(deps),
  });
}
