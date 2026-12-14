import { z } from "zod";
import {
  AttachmentSchema,
  CommentSchema,
  IdSchema,
  ProjectSchema,
  TaskSchema,
  TimestampSchema,
  WebhookSchema,
} from "./schemas";
import { RunMilestoneSchema } from "./run-milestone";
import { AgentRunChildSchema } from "./run-profile";
import { AgentRunSchema } from "./t3";
import { WorkQueueSchema, WorkQueueEntrySchema } from "./work-queue";
import { RunStuckSchema } from "./run-stuck";
import { WorkStallSchema } from "./work-stall";

const RunActivitySchema = z.strictObject({
  kind: z.enum(["command", "edit", "read", "thinking", "waiting"]),
  label: z.string().trim().min(1).max(120),
  startedAt: TimestampSchema,
  lastEventAt: TimestampSchema,
  stuck: RunStuckSchema.exactOptional(),
});

export type RunActivity = z.output<typeof RunActivitySchema>;

/**
 * Live workspace mutation events broadcast by the Worker's RealtimeHub Durable
 * Object over `/api/realtime`.
 */
export const RealtimeEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("agent_run.activity"),
    runId: IdSchema,
    taskId: IdSchema,
    activity: RunActivitySchema.nullable(),
  }),
  z.strictObject({
    type: z.literal("work_queue.updated"),
    queue: WorkQueueSchema,
  }),
  z.strictObject({
    type: z.literal("work_queue_item.updated"),
    entry: WorkQueueEntrySchema,
  }),
  /** Work stalled, its reason changed, or it moves again: `clearedAt` is set then (#BIT-456). */
  z.strictObject({
    type: z.literal("work_stall.updated"),
    stall: WorkStallSchema,
  }),
  z.strictObject({
    type: z.literal("project.created"),
    project: ProjectSchema,
  }),
  z.strictObject({
    type: z.literal("project.updated"),
    project: ProjectSchema,
  }),
  z.strictObject({
    type: z.literal("project.deleted"),
    id: IdSchema,
  }),
  z.strictObject({
    type: z.literal("task.created"),
    task: TaskSchema,
  }),
  z.strictObject({
    type: z.literal("task.updated"),
    task: TaskSchema,
  }),
  z.strictObject({
    type: z.literal("task.deleted"),
    id: IdSchema,
  }),
  z.strictObject({
    type: z.literal("comment.created"),
    comment: CommentSchema,
  }),
  z.strictObject({
    type: z.literal("comment.deleted"),
    id: IdSchema,
    taskId: IdSchema.exactOptional(),
  }),
  z.strictObject({
    type: z.literal("attachment.created"),
    attachment: AttachmentSchema,
  }),
  z.strictObject({
    type: z.literal("attachment.deleted"),
    id: IdSchema,
    taskId: IdSchema.exactOptional(),
  }),
  z.strictObject({
    type: z.literal("webhook.created"),
    webhook: WebhookSchema,
  }),
  z.strictObject({
    type: z.literal("webhook.updated"),
    webhook: WebhookSchema,
  }),
  z.strictObject({
    type: z.literal("webhook.deleted"),
    id: IdSchema,
  }),
  z.strictObject({
    type: z.literal("agent_run.updated"),
    run: AgentRunSchema,
  }),
  z.strictObject({
    type: z.literal("run_milestone.saved"),
    milestone: RunMilestoneSchema,
  }),
  z.strictObject({
    type: z.literal("agent_run_child.updated"),
    child: AgentRunChildSchema,
  }),
  z.strictObject({
    type: z.literal("task_run_profile.updated"),
    taskId: IdSchema,
  }),
  /** Someone's notification list changed (#BIT-317). Carries nothing: each client reads its own. */
  z.strictObject({
    type: z.literal("notifications.changed"),
  }),
  z.strictObject({
    type: z.literal("sync"),
  }),
]);

export type RealtimeEvent = z.output<typeof RealtimeEventSchema>;
