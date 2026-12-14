/** Which realtime events the notification center keeps (#BIT-317). */
import {
  NOTIFICATION_BODY_MAX_LENGTH,
  type AgentRun,
  type Comment,
  type NotificationKind,
  type RealtimeEvent,
  type Task,
  type WorkStall,
} from "@bitig/core";

export interface NotificationContext {
  /** The task before a `task.updated` event; without it no transition can be told apart. */
  readonly previous?: Task | undefined;
  /** The signed-in person who made the change in the web UI, who is not notified of it. */
  readonly excludeUserId?: string | undefined;
}

interface NotificationDraft {
  readonly kind: NotificationKind;
  readonly body: string;
  readonly dedupeKey?: string;
  readonly excludeUserId?: string;
}

export interface NotificationChange {
  readonly taskId: string;
  readonly drafts: readonly NotificationDraft[];
  /** The run left the states that notify, so entering one again is news. */
  readonly releaseDedupeKeys?: boolean;
}

const RUN_KINDS: Partial<Record<AgentRun["state"], NotificationKind>> = {
  finished: "run_finished",
  failed: "run_failed",
  waiting_for_approval: "run_waiting_approval",
};

function truncate(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= NOTIFICATION_BODY_MAX_LENGTH ? line : `${line.slice(0, NOTIFICATION_BODY_MAX_LENGTH - 1)}…`;
}

function openRequest(task: Task | undefined): string {
  return task?.needsHuman?.trim() ?? "";
}

/** `previous` is undefined for a new task, which can open requests but has not completed. */
function taskDrafts(task: Task, previous: Task | undefined): NotificationDraft[] {
  const drafts: NotificationDraft[] = [];
  if (openRequest(task) !== "" && openRequest(previous) === "") {
    drafts.push({ kind: "needs_human", body: truncate(openRequest(task)) });
  }
  if (task.pendingApproval === true && previous?.pendingApproval !== true) {
    drafts.push({ kind: "awaiting_approval", body: "" });
  }
  if (previous && previous.status !== "done" && task.status === "done") {
    drafts.push({ kind: "task_completed", body: "" });
  }
  return drafts;
}

function taskChange(task: Task, previous: Task | undefined, context: NotificationContext): NotificationChange {
  const { excludeUserId } = context;
  const drafts = taskDrafts(task, previous);
  return {
    taskId: task.id,
    drafts: excludeUserId === undefined ? drafts : drafts.map((draft) => ({ ...draft, excludeUserId })),
  };
}

/** Agent comments are mostly progress reports, so only people's comments are kept. */
function commentChange(comment: Comment): NotificationChange | undefined {
  if (comment.authorType !== "human") return undefined;
  const body = truncate(comment.author ? `${comment.author}: ${comment.body}` : comment.body);
  const draft: NotificationDraft = {
    kind: "comment",
    body,
    ...(comment.authorId === undefined ? {} : { excludeUserId: comment.authorId }),
  };
  return { taskId: comment.taskId, drafts: [draft] };
}

function runChange(run: AgentRun): NotificationChange {
  const kind = RUN_KINDS[run.state];
  if (kind === undefined) return { taskId: run.taskId, drafts: [], releaseDedupeKeys: true };
  return { taskId: run.taskId, drafts: [{ kind, body: "", dedupeKey: kind }] };
}

/** Records one notification when a task-linked stall opens; refreshes and clears stay silent. */
function stallChange(stall: WorkStall): NotificationChange | undefined {
  if (stall.clearedAt !== null || stall.taskId === null || stall.updatedAt !== stall.detectedAt) return undefined;
  return {
    taskId: stall.taskId,
    drafts: [{ kind: "work_stalled", body: truncate(stall.reason), dedupeKey: `work_stall:${stall.id}` }],
  };
}

export function notificationChange(event: RealtimeEvent, context: NotificationContext): NotificationChange | undefined {
  switch (event.type) {
    case "task.created":
      return taskChange(event.task, undefined, context);
    case "task.updated":
      return context.previous ? taskChange(event.task, context.previous, context) : undefined;
    case "comment.created":
      return commentChange(event.comment);
    case "agent_run.updated":
      return runChange(event.run);
    case "work_stall.updated":
      return stallChange(event.stall);
    default:
      return undefined;
  }
}
