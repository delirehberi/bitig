import {
  type AgentRun,
  nextLevelUp,
  type RunLevel,
  type T3ContinueModelOption,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import { isFailoverRun, isFailoverStop, listRunContinueOptions } from "../../failover/continue";
import { ignoreMissingT3Table } from "../provider-availability";
import { omitFalsy } from "../records";
import { currentTime, type T3ServiceDeps } from "./deps";

/** The level the task last ran at, else the one it would run at; a run without a level is matched by its model. */
function findCurrentLevelKey(
  run: AgentRun | null,
  configuredLevelKey: string | undefined,
  levels: readonly RunLevel[],
): string | undefined {
  const levelKey = run?.levelKey ?? configuredLevelKey;
  if (levelKey || !run?.model) return levelKey;
  const model = run.model.trim();
  return levels.find((level) => level.selection?.model.trim() === model)?.key;
}

function levelAbove(levelKey: string | undefined, levels: readonly RunLevel[]): RunLevel | undefined {
  return levelKey ? nextLevelUp(levels, levelKey) : undefined;
}

/** Failover owns usage-limit and temporary-error stops, so a stronger level is not offered for them (#BIT-297). */
function isHandledByFailover(run: AgentRun | null, stopReason: string | undefined, now: number): boolean {
  return run !== null && (isFailoverRun(run) || isFailoverStop(run, stopReason, now));
}

export async function resolveNextLevelUpForTask(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  run: AgentRun | null,
  { hostId, stopReason }: { hostId?: string | undefined; stopReason?: string | undefined },
): Promise<RunLevel | undefined> {
  const now = currentTime(deps);
  if (isHandledByFailover(run, stopReason, now)) return undefined;
  const task = await deps.storage.getTask(taskId);
  if (run?.state !== "failed" && !task?.needsHuman) return undefined;

  const [profile, projectSettings, levels] = await Promise.all([
    deps.store.getTaskRunProfile(taskId),
    task ? deps.store.getProjectRunSettings(task.projectId) : undefined,
    deps.store.listRunLevels({ ...omitFalsy({ hostId }), now }),
  ]);
  return levelAbove(findCurrentLevelKey(run, profile?.level ?? projectSettings?.defaultRunLevel, levels), levels);
}

async function resolveContinueOptionsForTask(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  run: AgentRun | null,
): Promise<readonly T3ContinueModelOption[] | undefined> {
  if (!run?.hostId) return undefined;
  if (run.state !== "limited" && run.state !== "failed" && run.state !== "stopped") {
    return undefined;
  }
  const task = await deps.storage.getTask(taskId);
  if (!task) return undefined;
  const now = currentTime(deps);
  const options = await ignoreMissingT3Table(
    listRunContinueOptions(deps.store, run, task.projectId, now),
    [],
  );
  return options.length > 0 ? options : undefined;
}

export async function enrichTaskRunLiveResponse(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskId: string,
  base: T3TaskRunLiveResponse,
  hostId?: string,
): Promise<T3TaskRunLiveResponse> {
  const [nextLevel, continueOptions] = await Promise.all([
    resolveNextLevelUpForTask(deps, taskId, base.run, {
      hostId: hostId ?? base.run?.hostId,
      stopReason: base.stopReason,
    }),
    resolveContinueOptionsForTask(deps, taskId, base.run),
  ]);
  return {
    ...base,
    ...(nextLevel ? { nextLevelUp: nextLevel } : {}),
    ...(continueOptions ? { continueOptions } : {}),
  };
}
