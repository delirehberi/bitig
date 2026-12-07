import {
  resolveRunSelection,
  sortRunLevels,
  type ProjectRunSettings,
  type ResolvedRunSelection,
  type RunLevel,
  type T3ModelSelection,
  type WorkQueuePlan,
} from "@bitig/core";
import type { StoredTaskRunProfile } from "@bitig/storage-d1";
import { QUEUEABLE_CLASSIFICATIONS, ROUTABLE_CLASSIFICATIONS } from "./classifications";
import { clock } from "./common";
import type { PlanContext } from "./plan-context";
import type { WorkQueuePlanLaneView, WorkQueuePlanRow, WorkQueueRunChoice, WorkQueueServiceDeps } from "./types";

/** Shown on rows whose level is a fallback because no profile exists and the router gave none. */
const WORK_QUEUE_DEFAULT_NOTE = "default, not routed";
const EFFORT_OPTION_IDS: ReadonlySet<string> = new Set(["effort", "reasoningEffort", "thinkingEffort"]);

type LevelLoader = (hostId: string | undefined) => Promise<readonly RunLevel[]>;

export function createLevelLoader(deps: WorkQueueServiceDeps): LevelLoader {
  const now = clock(deps);
  const cache = new Map<string, Promise<readonly RunLevel[]>>();
  return (hostId) => {
    const cacheKey = hostId ?? "";
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    const loading = deps.t3.store.listRunLevels({ ...(hostId ? { hostId } : {}), now });
    cache.set(cacheKey, loading);
    return loading;
  };
}

function effortOf(selection: T3ModelSelection | undefined, profile: StoredTaskRunProfile | undefined): string | null {
  const option = selection?.options?.find((candidate) => EFFORT_OPTION_IDS.has(candidate.id));
  if (option && typeof option.value === "string") return option.value;
  return profile?.effort ?? null;
}

function resolveWithLowestFallback(
  profile: StoredTaskRunProfile | undefined,
  projectDefaultLevel: string | undefined,
  levels: readonly RunLevel[],
): { resolved: ResolvedRunSelection; level: string | null } {
  const resolved = resolveRunSelection({ profile, projectDefaultLevel, levels });
  const lowest = resolved.source === "default" ? sortRunLevels(levels)[0] : undefined;
  if (!lowest) return { resolved, level: resolved.levelKey ?? null };
  return { resolved: resolveRunSelection({ explicitLevel: lowest.key, levels }), level: lowest.key };
}

/**
 * Resolves a task's level, model and effort the way a launch would, with the
 * queue's extra rule: when neither a profile nor the project default names a
 * level, the organisation's lowest level is used and the row is marked.
 */
function resolveRunChoice(
  profile: StoredTaskRunProfile | undefined,
  projectDefaultLevel: string | undefined,
  levels: readonly RunLevel[],
): WorkQueueRunChoice {
  const { resolved, level } = resolveWithLowestFallback(profile, projectDefaultLevel, levels);
  const source = resolved.profileSource ?? "default";
  return {
    level,
    providerInstanceId: resolved.selection?.providerInstanceId ?? null,
    model: resolved.selection?.model ?? null,
    effort: effortOf(resolved.selection, profile),
    source,
    ...(source === "default" ? { note: WORK_QUEUE_DEFAULT_NOTE } : {}),
    selection: resolved.selection ?? null,
  };
}

async function buildRow(
  entry: WorkQueuePlan["items"][number],
  { context, settings, loadLevels }: RowSources,
): Promise<WorkQueuePlanRow> {
  const base = {
    code: entry.code,
    raw: entry.item.raw,
    classification: entry.classification,
    queueable: QUEUEABLE_CLASSIFICATIONS.has(entry.classification),
    ...(entry.related ? { related: entry.related } : {}),
  };
  const task = entry.task ? context.tasksById.get(entry.task.id) : undefined;
  if (!task) return base;
  const described = {
    ...base,
    taskId: task.id,
    title: task.title,
    projectId: task.projectId,
    ...(entry.isUmbrella ? { isUmbrella: true } : {}),
  };
  if (!ROUTABLE_CLASSIFICATIONS.has(entry.classification)) return described;
  const levels = await loadLevels(context.hostIdByProjectId.get(task.projectId));
  const run = resolveRunChoice(
    context.profilesByTaskId.get(task.id),
    settings.get(task.projectId)?.defaultRunLevel,
    levels,
  );
  return { ...described, run };
}

interface RowSources {
  readonly context: PlanContext;
  readonly settings: ReadonlyMap<string, ProjectRunSettings | undefined>;
  readonly loadLevels: LevelLoader;
}

export async function buildRows(plan: WorkQueuePlan, sources: RowSources): Promise<WorkQueuePlanRow[]> {
  return await Promise.all(plan.items.map((entry) => buildRow(entry, sources)));
}

export function buildLanes(context: PlanContext, plan: WorkQueuePlan): WorkQueuePlanLaneView[] {
  return plan.lanes.map((lane) => ({
    projectId: lane.project.id,
    projectKey: lane.project.key,
    projectName: context.projectsById.get(lane.project.id)?.name ?? lane.project.key,
    needsQueueUmbrella: lane.needsQueueUmbrella,
    codes: lane.items.map((entry) => entry.code),
    waves: lane.waves.map((wave) => ({
      number: wave.number,
      codes: wave.tasks.map((task) => task.code),
      skipped: wave.skipped,
    })),
  }));
}
