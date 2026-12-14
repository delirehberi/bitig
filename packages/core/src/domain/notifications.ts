/** Notification center entries (#BIT-317): one persisted row per recipient. */
import { z } from "zod";
import { IdSchema, TimestampSchema } from "./schemas";

const NOTIFICATION_KINDS = [
  "run_finished",
  "run_failed",
  "run_waiting_approval",
  "needs_human",
  "awaiting_approval",
  "task_completed",
  "work_stalled",
  "comment",
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_PAGE_SIZE = 50;
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTIFICATION_BODY_MAX_LENGTH = 200;

export const NOTIFICATION_KIND_LABELS: Readonly<Record<NotificationKind, string>> = {
  run_finished: "Agent run finished",
  run_failed: "Agent run failed",
  run_waiting_approval: "Agent is waiting for your approval",
  needs_human: "Needs your input",
  awaiting_approval: "Task is awaiting approval",
  task_completed: "Task completed",
  work_stalled: "Work stalled",
  comment: "New comment",
};

const NotificationSchema = z.strictObject({
  id: IdSchema,
  kind: z.enum(NOTIFICATION_KINDS),
  taskId: IdSchema,
  /** Ticket code, or the task ID while it has none. */
  taskRef: z.string().min(1),
  taskTitle: z.string(),
  body: z.string(),
  createdAt: TimestampSchema,
  readAt: TimestampSchema.nullable(),
});

export type Notification = z.output<typeof NotificationSchema>;

export const NotificationPageSchema = z.strictObject({
  items: z.array(NotificationSchema),
  unreadCount: z.number().int().nonnegative(),
  /** Pass as `before` to read the next page; null on the last one. */
  nextBefore: IdSchema.nullable(),
});

export type NotificationPage = z.output<typeof NotificationPageSchema>;
