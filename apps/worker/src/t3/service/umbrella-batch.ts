import {
  DEFAULT_MAX_PARALLEL_CHILDREN,
  isActiveAgentRunState,
  type ParallelBatchCandidate,
  pickParallelBatch,
  type SkippedParallelCandidate,
  type Task,
} from "@bitig/core";
import { omitFalsy } from "../records";
import { FINISHED_TASK_STATUSES } from "./child-state";
import type { SkippedReadyChildSummary } from "./start-children";
import { codeOf, type UmbrellaData } from "./umbrella-data";

interface UmbrellaBatch {
  readonly picked: readonly ParallelBatchCandidate[];
  readonly skipped: SkippedReadyChildSummary[];
  readonly maxParallelChildren: number;
}

function listUnfinishedDependencies(data: UmbrellaData, task: Task): string[] {
  const { parentTask, hierarchyMode, taskById } = data;
  return (task.dependsOn ?? [])
    .filter((id) => hierarchyMode !== "legacy" || id !== parentTask.id)
    .map((id) => taskById.get(id))
    .filter((dependency) => dependency !== undefined)
    .filter((dependency) => !FINISHED_TASK_STATUSES.has(dependency.status))
    .map((dependency) => codeOf(data, dependency) ?? dependency.id);
}

function toCandidate(data: UmbrellaData, task: Task): ParallelBatchCandidate {
  return {
    id: task.id,
    ...omitFalsy({ code: codeOf(data, task) }),
    pendingApproval: Boolean(task.pendingApproval),
    blockedBy: listUnfinishedDependencies(data, task),
    profile: data.profileByTaskId.get(task.id),
  };
}

/** The skip entry of a child that already has a session of its own. */
function describeActiveChild(data: UmbrellaData, task: Task): SkippedReadyChildSummary | undefined {
  const run = data.runByTaskId.get(task.id);
  if (!run || !isActiveAgentRunState(run.state)) return undefined;
  const code = codeOf(data, task);
  return {
    taskId: task.id,
    ...omitFalsy({ code }),
    title: task.title,
    reason: "already_running",
    detail: `${code ?? task.title} already has an active T3 session (${run.state}).`,
  };
}

function findTask(data: UmbrellaData, idOrCode: string): Task | undefined {
  return data.taskById.get(idOrCode) ?? data.tasks.find((task) => codeOf(data, task) === idOrCode);
}

function describeSkip(data: UmbrellaData, skip: SkippedParallelCandidate): SkippedReadyChildSummary {
  const { taskId, code, reason, message, blockingTask, blockingPath } = skip;
  const blocker = blockingTask ? findTask(data, blockingTask) : undefined;
  return {
    taskId,
    title: data.taskById.get(taskId)?.title ?? taskId,
    reason,
    detail: message,
    ...omitFalsy({
      code,
      blockingTaskId: blocker?.id,
      blockingTaskCode: (blocker && codeOf(data, blocker)) ?? blockingTask,
      overlappingPath: blockingPath,
    }),
  };
}

/** The project's limit, or less when the caller asked for at most `max` new children. */
function limitParallelChildren(projectLimit: number, runningCount: number, max: number | undefined): number {
  if (max === undefined || !Number.isFinite(max) || max < 1) return projectLimit;
  return Math.min(projectLimit, runningCount + Math.floor(max));
}

/** Picks the children that can start now, and says why the other open ones wait. */
export function pickUmbrellaBatch(
  data: UmbrellaData,
  childTasks: readonly Task[],
  max: number | undefined,
): UmbrellaBatch {
  const { running, settings } = data;
  const runningIds = new Set(running.map((child) => child.id));
  const candidates: ParallelBatchCandidate[] = [];
  const activeChildren: SkippedReadyChildSummary[] = [];
  for (const task of childTasks) {
    if (FINISHED_TASK_STATUSES.has(task.status) || runningIds.has(task.id)) continue;
    const activeChild = describeActiveChild(data, task);
    if (activeChild) activeChildren.push(activeChild);
    else candidates.push(toCandidate(data, task));
  }

  const maxParallelChildren = settings?.maxParallelChildren ?? DEFAULT_MAX_PARALLEL_CHILDREN;
  const { picked, skipped } = pickParallelBatch(candidates, {
    running,
    cap: limitParallelChildren(maxParallelChildren, running.length, max),
    serialPaths: settings?.serialPaths ?? [],
  });
  return {
    picked,
    skipped: [...activeChildren, ...skipped.map((skip) => describeSkip(data, skip))],
    maxParallelChildren,
  };
}
