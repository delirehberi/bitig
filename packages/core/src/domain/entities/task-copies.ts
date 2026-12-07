import type { Task } from "../types";

/** A deep copy: callers that mutate it never touch stored state. */
export function cloneTask(task: Task): Task {
  const copy = { ...task };
  if (task.labels !== undefined) copy.labels = [...task.labels];
  if (task.dependsOn !== undefined) copy.dependsOn = [...task.dependsOn];
  if (task.checklist !== undefined) copy.checklist = task.checklist.map((item) => ({ ...item }));
  if (task.activity !== undefined) copy.activity = task.activity.map((entry) => ({ ...entry }));
  return copy;
}

/** Returns a deep copy of `task` with `commentCount` set when `count > 0` and omitted otherwise. */
export function withTaskCommentCount(task: Task, count: number): Task {
  const copy = cloneTask(task);
  if (count > 0) {
    copy.commentCount = count;
  } else {
    delete copy.commentCount;
  }
  return copy;
}

/** Returns a deep copy of `task` with `attachmentCount` set when `count > 0` and omitted otherwise. */
export function withTaskAttachmentCount(task: Task, count: number): Task {
  const copy = cloneTask(task);
  if (count > 0) {
    copy.attachmentCount = count;
  } else {
    delete copy.attachmentCount;
  }
  return copy;
}

/**
 * Canonical task ordering every adapter must return: `order` ascending with
 * unset values last, then `createdAt`, then `id` as a stable tiebreaker.
 */
export function compareTasks(a: Task, b: Task): number {
  if (a.order !== b.order) {
    if (a.order === undefined) return 1;
    if (b.order === undefined) return -1;
    return a.order - b.order;
  }
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
