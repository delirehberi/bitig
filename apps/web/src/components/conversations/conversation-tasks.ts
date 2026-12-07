import {
  taskCode,
  type Project,
  type ProjectT3Thread,
  type T3ThreadMessage,
  type Task,
  type TaskStatus,
} from "@bitig/core";
import type { ReviewTask } from "../task-review/types";

const APPROVED_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  todo: "Approved",
  in_progress: "In progress",
  done: "Done",
  archived: "Rejected",
};

/**
 * Tasks drafted in this conversation, oldest first. Agents are given the Bitig conversation ID, but
 * one that passes its own T3 thread ID instead still lands in the right conversation.
 */
export function tasksForConversation(tasks: readonly Task[], thread: ProjectT3Thread): Task[] {
  return tasks
    .filter((task) => task.sourceThreadId === thread.id || task.sourceThreadId === thread.threadId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.number ?? 0) - (b.number ?? 0));
}

export interface PlacedTasks {
  /** Tasks to show right after the message at this position. */
  readonly afterPosition: ReadonlyMap<number, readonly Task[]>;
  /** Tasks no loaded message can anchor; shown after the last message. */
  readonly trailing: readonly Task[];
}

/**
 * Places tasks by turn: a turn runs from one user message to the next, and a task belongs to the
 * last turn that had started when it was created. Its group follows that turn's last message. User
 * message times are used because the agent's replies are stamped after the tools it called.
 */
export function placeTasksByTurn(messages: readonly T3ThreadMessage[], tasks: readonly Task[]): PlacedTasks {
  const turnStarts = messages.flatMap((message, index) =>
    message.role === "user" && message.updatedAt ? [{ index, time: Date.parse(message.updatedAt) }] : [],
  );
  const afterPosition = new Map<number, Task[]>();
  const trailing: Task[] = [];
  for (const task of tasks) {
    const created = Date.parse(task.createdAt);
    // Clock skew between Bitig and the T3 host can date a draft before the first prompt.
    const turn = Math.max(
      0,
      turnStarts.findLastIndex((start) => start.time <= created),
    );
    const nextTurn = turnStarts[turn + 1];
    const anchor = turnStarts.length > 0 ? messages[(nextTurn?.index ?? messages.length) - 1] : undefined;
    if (!anchor) {
      trailing.push(task);
      continue;
    }
    afterPosition.set(anchor.position, [...(afterPosition.get(anchor.position) ?? []), task]);
  }
  return { afterPosition, trailing };
}

export function reviewStatusLabel(task: Task): string {
  if (task.status !== "archived" && task.pendingApproval) return "Awaiting approval";
  return APPROVED_STATUS_LABELS[task.status];
}

export function toReviewTask(task: Task, project: Project | undefined, runLevel: string | undefined): ReviewTask {
  let state: ReviewTask["state"] = task.pendingApproval ? "pending" : "approved";
  if (task.status === "archived") state = "rejected";
  return {
    id: task.id,
    code: taskCode(task, project),
    title: task.title,
    description: task.description,
    projectLabel: project?.name ?? "Unknown project",
    priority: task.priority,
    runLevel,
    labels: task.labels ?? [],
    state,
    statusLabel: reviewStatusLabel(task),
  };
}
