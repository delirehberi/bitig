import { pickParallelBatch } from "../run-profile";
import type { TaskLookup } from "./classify";
import type { DependencyGraph } from "./dependencies";
import type {
  WorkQueueClassification,
  WorkQueueLane,
  WorkQueuePlanItem,
  WorkQueuePlanProject,
  WorkQueuePlanTask,
  WorkQueueWave,
  WorkQueueWaveSkip,
} from "./model";

const LANE_CLASSIFICATIONS: ReadonlySet<WorkQueueClassification> = new Set([
  "ready",
  "after_queued_task",
  "needs_approval",
]);

interface LaneState {
  readonly project: WorkQueuePlanProject;
  readonly items: readonly WorkQueuePlanItem[];
  readonly waves: WorkQueueWave[];
  remaining: readonly WorkQueuePlanTask[];
}

interface WaveContext {
  readonly graph: DependencyGraph;
  readonly lookup: TaskLookup;
  readonly completed: ReadonlySet<string>;
}

function assertParallelCap(project: WorkQueuePlanProject): void {
  const cap = project.maxParallelChildren;
  if (cap !== undefined && (!Number.isInteger(cap) || cap < 1)) {
    throw new Error(`Invalid maxParallelChildren for project ${project.key}`);
  }
}

function taskOrder(task: WorkQueuePlanTask): number {
  return task.order ?? Number.MAX_SAFE_INTEGER;
}

function createLane(
  project: WorkQueuePlanProject,
  items: readonly WorkQueuePlanItem[],
): LaneState | undefined {
  const laneItems = items.filter(
    (entry) => entry.task?.projectId === project.id && LANE_CLASSIFICATIONS.has(entry.classification),
  );
  if (!laneItems.length) return undefined;
  assertParallelCap(project);
  const remaining = laneItems
    .flatMap((entry) => entry.task ?? [])
    .sort((left, right) => taskOrder(left) - taskOrder(right));
  return { project, items: laneItems, waves: [], remaining };
}

function waitingOn(context: WaveContext, task: WorkQueuePlanTask): string[] {
  return (context.graph.blockersById.get(task.id) ?? []).filter(
    (reference) => !context.completed.has(context.graph.ownerId(reference) ?? ""),
  );
}

/** Plans one project's next wave and returns the ids it picked. */
function planWave(lane: LaneState, number: number, context: WaveContext): string[] {
  const { project, remaining } = lane;
  const available = remaining.filter((task) => waitingOn(context, task).length === 0);
  const candidates = available.map((task) => ({ id: task.id, code: task.code, profile: task.profile }));
  const batch = pickParallelBatch(candidates, { cap: project.maxParallelChildren, serialPaths: project.serialPaths });
  const pickedIds = new Set(batch.picked.map((candidate) => candidate.id));
  const blocked = remaining.filter((task) => !available.includes(task));
  const skipped: WorkQueueWaveSkip[] = [
    ...batch.skipped.map((skip) => ({ code: skip.task.code, reason: skip.reason, message: skip.message })),
    ...blocked.map((task) => ({
      code: task.code,
      reason: "dependency" as const,
      message: `Waiting for ${waitingOn(context, task).map(context.lookup.label).join(", ")}`,
    })),
  ];
  lane.waves.push({ number, tasks: available.filter((task) => pickedIds.has(task.id)), skipped });
  lane.remaining = remaining.filter((task) => !pickedIds.has(task.id));
  return [...pickedIds];
}

function scheduleWaves(lanes: readonly LaneState[], graph: DependencyGraph, lookup: TaskLookup): void {
  const completed = new Set<string>();
  let waveNumber = 0;
  while (lanes.some((lane) => lane.remaining.length > 0)) {
    waveNumber += 1;
    const picked = lanes
      .filter((lane) => lane.remaining.length > 0)
      .flatMap((lane) => planWave(lane, waveNumber, { graph, lookup, completed }));
    if (!picked.length) break;
    for (const id of picked) completed.add(id);
  }
}

export function buildLanes(
  projects: readonly WorkQueuePlanProject[],
  items: readonly WorkQueuePlanItem[],
  { graph, lookup }: { graph: DependencyGraph; lookup: TaskLookup },
): WorkQueueLane[] {
  const lanes = projects.flatMap((project) => createLane(project, items) ?? []);
  scheduleWaves(lanes, graph, lookup);
  return lanes.map((lane) => ({
    project: lane.project,
    needsQueueUmbrella: lane.items.length >= 2,
    items: lane.items,
    waves: lane.waves,
  }));
}
