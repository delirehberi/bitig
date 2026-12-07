import type { Task } from "../types";
import type { TaskTiming, SubtaskTiming } from "./model";

function clampNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Computes lifecycle timestamps and durations for a task.
 * Active `spentMs` is measured from `startedAt` (or from recorded subtask timings when
 * `startedAt` is absent), never from `createdAt` backlog wait time.
 * Pass `nowMs` when you want live elapsed time for an `in_progress` task.
 */
export function getTaskTiming(task: Task, nowMs?: number): TaskTiming {
  const createdMs = Date.parse(task.createdAt);
  const startedMs = task.startedAt !== undefined ? Date.parse(task.startedAt) : undefined;
  const completedMs = task.completedAt !== undefined ? Date.parse(task.completedAt) : undefined;

  const leadTimeMs =
    startedMs !== undefined && Number.isFinite(startedMs) && Number.isFinite(createdMs)
      ? clampNonNegative(startedMs - createdMs)
      : undefined;

  let spentMs: number | undefined;
  if (startedMs !== undefined && Number.isFinite(startedMs)) {
    if (completedMs !== undefined && Number.isFinite(completedMs)) {
      spentMs = clampNonNegative(completedMs - startedMs);
    } else if (task.status === "done" || task.status === "archived") {
      const updatedMs = Date.parse(task.updatedAt);
      if (Number.isFinite(updatedMs)) {
        spentMs = clampNonNegative(updatedMs - startedMs);
      }
    } else if (task.status === "in_progress") {
      const endMs = nowMs ?? Date.parse(task.updatedAt);
      if (Number.isFinite(endMs)) {
        spentMs = clampNonNegative(endMs - startedMs);
      }
    }
  } else if (task.checklist !== undefined && task.checklist.length > 0) {
    const subtaskTimings = getSubtaskTimings(task, nowMs);
    let subtaskTotalMs = 0;
    let hasSubtaskDuration = false;
    for (const sub of subtaskTimings) {
      if (sub.spentMs !== undefined) {
        subtaskTotalMs += sub.spentMs;
        hasSubtaskDuration = true;
      }
    }
    if (hasSubtaskDuration) {
      spentMs = subtaskTotalMs;
    }
  }

  const totalTurnaroundMs =
    completedMs !== undefined && Number.isFinite(completedMs) && Number.isFinite(createdMs)
      ? clampNonNegative(completedMs - createdMs)
      : undefined;

  return {
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    leadTimeMs,
    spentMs,
    totalTurnaroundMs,
  };
}

/**
 * Computes timestamps and durations for each subtask in `task.checklist`.
 * When a completed subtask has no explicit `startedAt`, its duration is anchored
 * to the previous completed subtask's `completedAt` (or `task.startedAt` when recorded).
 */
export function getSubtaskTimings(task: Task, nowMs?: number): SubtaskTiming[] {
  const items = task.checklist ?? [];
  let previousCompletedMs =
    task.startedAt !== undefined ? Date.parse(task.startedAt) : undefined;

  return items.map((item, index) => {
    const explicitStartMs = item.startedAt !== undefined ? Date.parse(item.startedAt) : undefined;
    const completedMs = item.completedAt !== undefined ? Date.parse(item.completedAt) : undefined;

    let spentMs: number | undefined;
    if (completedMs !== undefined && Number.isFinite(completedMs)) {
      const anchorMs =
        explicitStartMs !== undefined && Number.isFinite(explicitStartMs)
          ? explicitStartMs
          : previousCompletedMs !== undefined &&
              Number.isFinite(previousCompletedMs) &&
              previousCompletedMs <= completedMs
            ? previousCompletedMs
            : undefined;
      if (anchorMs !== undefined) {
        spentMs = clampNonNegative(completedMs - anchorMs);
      }
      if (
        previousCompletedMs === undefined ||
        !Number.isFinite(previousCompletedMs) ||
        completedMs >= previousCompletedMs
      ) {
        previousCompletedMs = completedMs;
      }
    } else if (
      !item.done &&
      explicitStartMs !== undefined &&
      Number.isFinite(explicitStartMs) &&
      nowMs !== undefined &&
      Number.isFinite(nowMs)
    ) {
      spentMs = clampNonNegative(nowMs - explicitStartMs);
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
