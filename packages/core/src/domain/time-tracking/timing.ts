import type { Task } from "../types";
import type { TaskTiming, SubtaskTiming } from "./model";

function clampNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** The parsed timestamp in milliseconds, or `undefined` when absent or unparseable. */
function parseMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Non-negative duration between two instants, when both are known. */
function durationMs(fromMs: number | undefined, toMs: number | undefined): number | undefined {
  if (fromMs === undefined || toMs === undefined) return undefined;
  return clampNonNegative(toMs - fromMs);
}

/** Where a started task's active time ends: completion, last update once closed, or now. */
function activeEndMs(task: Task, nowMs: number | undefined): number | undefined {
  const completedMs = parseMs(task.completedAt);
  if (completedMs !== undefined) return completedMs;
  if (isCompletedTaskStatus(task)) return parseMs(task.updatedAt);
  if (task.status !== "in_progress") return undefined;
  const endMs = nowMs ?? Date.parse(task.updatedAt);
  return Number.isFinite(endMs) ? endMs : undefined;
}

/** Total of the recorded subtask durations, or `undefined` when no subtask has one. */
function subtaskSpentMs(task: Task, nowMs: number | undefined): number | undefined {
  const durations = getSubtaskTimings(task, nowMs).flatMap((sub) =>
    sub.spentMs === undefined ? [] : [sub.spentMs],
  );
  return durations.length > 0 ? durations.reduce((total, ms) => total + ms, 0) : undefined;
}

/**
 * Computes lifecycle timestamps and durations for a task.
 * Active `spentMs` is measured from `startedAt` (or from recorded subtask timings when
 * `startedAt` is absent), never from `createdAt` backlog wait time.
 * Pass `nowMs` when you want live elapsed time for an `in_progress` task.
 */
export function getTaskTiming(task: Task, nowMs?: number): TaskTiming {
  const createdMs = parseMs(task.createdAt);
  const startedMs = parseMs(task.startedAt);
  return {
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    leadTimeMs: durationMs(createdMs, startedMs),
    spentMs:
      startedMs === undefined
        ? subtaskSpentMs(task, nowMs)
        : durationMs(startedMs, activeEndMs(task, nowMs)),
    totalTurnaroundMs: durationMs(createdMs, parseMs(task.completedAt)),
  };
}

/** A completed subtask runs from its own start, else from an earlier completion before it. */
function completedSubtaskSpentMs(
  completedMs: number,
  explicitStartMs: number | undefined,
  previousCompletedMs: number | undefined,
): number | undefined {
  if (explicitStartMs !== undefined) return clampNonNegative(completedMs - explicitStartMs);
  if (previousCompletedMs === undefined || previousCompletedMs > completedMs) return undefined;
  return clampNonNegative(completedMs - previousCompletedMs);
}

/** Elapsed time of an open subtask that was explicitly started. */
function openSubtaskSpentMs(
  done: boolean,
  explicitStartMs: number | undefined,
  nowMs: number | undefined,
): number | undefined {
  if (done || nowMs === undefined || !Number.isFinite(nowMs)) return undefined;
  return durationMs(explicitStartMs, nowMs);
}

/**
 * Computes timestamps and durations for each subtask in `task.checklist`.
 * When a completed subtask has no explicit `startedAt`, its duration is anchored
 * to the previous completed subtask's `completedAt` (or `task.startedAt` when recorded).
 */
export function getSubtaskTimings(task: Task, nowMs?: number): SubtaskTiming[] {
  const items = task.checklist ?? [];
  let previousCompletedMs = parseMs(task.startedAt);

  return items.map((item, index) => {
    const explicitStartMs = parseMs(item.startedAt);
    const completedMs = parseMs(item.completedAt);
    const spentMs =
      completedMs === undefined
        ? openSubtaskSpentMs(item.done, explicitStartMs, nowMs)
        : completedSubtaskSpentMs(completedMs, explicitStartMs, previousCompletedMs);
    if (completedMs !== undefined) {
      previousCompletedMs = Math.max(completedMs, previousCompletedMs ?? completedMs);
    }

    return {
      index,
      text: item.text,
      done: item.done,
      startedAt: item.startedAt,
      completedAt: item.completedAt,
      spentMs,
    };
  });
}

export function isCompletedTaskStatus(task: Task): boolean {
  return task.status === "done" || task.status === "archived";
}
