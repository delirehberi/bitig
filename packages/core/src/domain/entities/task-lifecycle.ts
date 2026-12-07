import type { Task } from "../types";

export function resolveTaskLifecycleTimestamps(
  task: Task,
  nextStatus: Task["status"],
  updatedAt: string,
): { readonly startedAt: string | undefined; readonly completedAt: string | undefined } {
  switch (nextStatus) {
    case "todo":
      return { startedAt: undefined, completedAt: undefined };
    case "in_progress":
      return {
        startedAt: task.startedAt ?? updatedAt,
        completedAt: undefined,
      };
    case "done":
      return {
        startedAt: task.startedAt,
        completedAt: task.status === "done" ? (task.completedAt ?? updatedAt) : updatedAt,
      };
    case "archived":
      return {
        startedAt: task.startedAt,
        completedAt: task.completedAt ?? updatedAt,
      };
  }
}

export function resolveTaskLifecycleActors(
  task: Task,
  nextStatus: Task["status"],
  actor: string | undefined,
): { readonly startedBy: string | undefined; readonly completedBy: string | undefined } {
  switch (nextStatus) {
    case "todo":
      return { startedBy: undefined, completedBy: undefined };
    case "in_progress":
      return {
        startedBy: task.startedBy ?? (task.startedAt === undefined ? actor : undefined),
        completedBy: undefined,
      };
    case "done":
      return {
        startedBy: task.startedBy,
        completedBy: task.status === "done" ? (task.completedBy ?? actor) : actor,
      };
    case "archived":
      return {
        startedBy: task.startedBy,
        completedBy: task.completedBy ?? actor,
      };
  }
}
