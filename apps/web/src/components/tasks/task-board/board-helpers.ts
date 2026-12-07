import type { DragEvent } from "react";
import type { Task, TaskStatus, UpdateTaskInput } from "@bitig/core";
import { planMove } from "../reorder";

export interface TaskMove {
  readonly task: Task;
  readonly patch: UpdateTaskInput;
}

export const ACTIVE_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "done"];
export const ARCHIVE_ICON_SIZE = 15;
export const BACKLOG_COLUMN = "backlog";

export const COLUMN_CONFIG: Record<TaskStatus, { readonly label: string; readonly dotClass: string }> = {
  todo: { label: "To Do", dotClass: "bg-rule-strong" },
  in_progress: { label: "In Progress", dotClass: "bg-accent" },
  done: { label: "Done", dotClass: "bg-ok" },
  archived: { label: "Archived", dotClass: "bg-ink-3" },
};

export interface DropTarget {
  readonly status: TaskStatus | typeof BACKLOG_COLUMN;
  readonly index: number;
}

export function reservedOrdersForStatus(
  sourceTasks: readonly Task[],
  visibleTaskIds: ReadonlySet<string>,
  status: TaskStatus,
): ReadonlySet<number> {
  const reserved = new Set<number>();
  for (const candidate of sourceTasks) {
    if (visibleTaskIds.has(candidate.id)) continue;
    if (candidate.pendingApproval === true || candidate.status !== status) continue;
    if (candidate.order !== undefined) reserved.add(candidate.order);
  }
  return reserved;
}

export function reservedOrdersForBacklog(
  sourceTasks: readonly Task[],
  visibleTaskIds: ReadonlySet<string>,
): ReadonlySet<number> {
  const reserved = new Set<number>();
  for (const candidate of sourceTasks) {
    if (visibleTaskIds.has(candidate.id)) continue;
    if (candidate.pendingApproval !== true) continue;
    if (candidate.order !== undefined) reserved.add(candidate.order);
  }
  return reserved;
}

export function computeStatusMoves(opts: {
  readonly column: readonly Task[];
  readonly task: Task;
  readonly status: TaskStatus;
  readonly index: number;
  readonly reserved: ReadonlySet<number>;
}): TaskMove[] {
  const { column, task, status, index, reserved } = opts;
  if (task.pendingApproval === true && status !== "todo") return [];
  const changes = planMove(column, task, index, reserved);
  const statusChanged = task.status !== status;
  const promotedFromBacklog = task.pendingApproval === true;
  if (changes.length === 0 && !statusChanged) return [];

  return changes.map(({ task: t, order }): TaskMove => {
    if (t.id === task.id && promotedFromBacklog) {
      return { task: t, patch: { status: "todo", pendingApproval: null, order } };
    }
    if (t.id === task.id && statusChanged) {
      return { task: t, patch: { status, order } };
    }
    return { task: t, patch: { order } };
  });
}

export function computeBacklogMoves(
  backlogTasks: readonly Task[],
  task: Task,
  index: number,
  reserved: ReadonlySet<number>,
): TaskMove[] {
  const changes = planMove(backlogTasks, task, index, reserved);
  if (changes.length === 0) return [];
  return changes.map(({ task: changedTask, order }): TaskMove => ({
    task: changedTask,
    patch:
      changedTask.id === task.id && task.pendingApproval !== true
        ? { status: "todo", pendingApproval: true, order }
        : { order },
  }));
}

export function computeColumnDropIndex(
  event: DragEvent<HTMLElement>,
  draggedId: string | null,
  columnTasks: readonly Task[],
): number {
  const cards = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-task-id]")).filter(
    (el) => el.dataset.taskId !== draggedId,
  );
  const below = cards.findIndex((el) => {
    const rect = el.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2;
  });
  return below === -1 ? columnTasks.filter((t) => t.id !== draggedId).length : below;
}
