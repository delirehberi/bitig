import type { T3ModelSelection, Task } from "@bitig/core";
import type { PlanContext } from "./plan-context";
import type { WorkQueuePlanView } from "./types";

/** Above this many codes a non-contiguous umbrella title is shortened to a span. */
const QUEUE_UMBRELLA_TITLE_LIST_MAX = 5;

function isContiguous(numbers: readonly number[]): boolean {
  return numbers.every((value, index) => index === 0 || value === (numbers[index - 1] ?? value) + 1);
}

/** "Queue: BIT-92..BIT-102" for a run of codes; a short list is spelled out when it has gaps. */
export function queueUmbrellaTitle(tasks: readonly Task[], codes: ReadonlyMap<string, string>): string {
  const sorted = [...tasks].sort((left, right) => (left.number ?? 0) - (right.number ?? 0));
  const sortedCodes = sorted.flatMap((task) => codes.get(task.id) ?? []);
  const first = sortedCodes[0] ?? "";
  const last = sortedCodes[sortedCodes.length - 1] ?? first;
  if (isContiguous(sorted.map((task) => task.number ?? 0))) return `Queue: ${first}..${last}`;
  if (sortedCodes.length <= QUEUE_UMBRELLA_TITLE_LIST_MAX) return `Queue: ${sortedCodes.join(", ")}`;
  return `Queue: ${first}..${last} (${String(sortedCodes.length)} tasks)`;
}

interface QueuedLaneTask {
  readonly task: Task;
  readonly code: string;
  readonly selection: T3ModelSelection | null;
}

export interface QueuedLane {
  readonly projectId: string;
  readonly tasks: readonly QueuedLaneTask[];
}

/** Queueable rows per lane, in lane order and then wave order, so positions follow the plan. */
export function queuedLanes(context: PlanContext, view: WorkQueuePlanView): QueuedLane[] {
  const queueable = new Map(view.rows.filter((row) => row.queueable).map((row) => [row.code, row]));
  const placed = new Set<string>();
  const takeTask = (code: string): QueuedLaneTask[] => {
    const row = queueable.get(code);
    const task = row?.taskId ? context.tasksById.get(row.taskId) : undefined;
    if (!row || !task || placed.has(code)) return [];
    placed.add(code);
    return [{ task, code, selection: row.run?.selection ?? null }];
  };
  return view.lanes.flatMap((lane) => {
    const tasks = [...lane.waves.flatMap((wave) => wave.codes), ...lane.codes].flatMap(takeTask);
    return tasks.length > 0 ? [{ projectId: lane.projectId, tasks }] : [];
  });
}
