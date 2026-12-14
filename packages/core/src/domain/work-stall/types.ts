/**
 * Stalled work (#BIT-456): a task, queue entry or queue that nothing running can move on. Detection
 * only records it. Restart, skip and remove are actions a person takes.
 */
import { z } from "zod";
import { IdSchema, TimestampSchema } from "../schemas";

/** Umbrellas are tasks, so they are stored with the `task` subject. */
const WORK_STALL_SUBJECTS = ["task", "queue_entry", "queue"] as const;
export type WorkStallSubject = (typeof WORK_STALL_SUBJECTS)[number];

const WORK_STALL_CODES = [
  /** The task is in progress, but its run finished, failed or was stopped. */
  "run_ended",
  /** The run is working, but a live read showed its thread idle. */
  "run_silent",
  /** The run's T3 host cannot be reached. */
  "host_offline",
  /** A provider limit paused the run, and no future retry is scheduled. */
  "limit_without_retry",
  /** The umbrella finished without the clean Git metadata its waiting children start from. */
  "umbrella_missing_git",
  /** The umbrella waits on child sessions, but none of them is running. */
  "umbrella_children_idle",
  /** A dependency is itself stalled. */
  "dependency_stalled",
  /** Nothing is working on a dependency, and nothing is set to start it. */
  "dependency_not_started",
  /** A dependency is done, but its umbrella ended without merging it. */
  "dependency_unmerged",
  /** The queue entry failed and waits to be retried or skipped. */
  "queue_entry_failed",
  /** The entry's project has no connected T3 host. */
  "host_not_connected",
  /** The queue paused itself because the T3 sign-in expired. */
  "host_sign_in_expired",
  /** Nothing in the queue moved for the configured time. */
  "queue_no_progress",
] as const;
export type WorkStallCode = (typeof WORK_STALL_CODES)[number];

export const WORK_STALL_REASON_MAX = 500;

export const WorkStallSchema = z.strictObject({
  /** Stays the same until the stall clears, so one notification can be sent per stall. */
  id: IdSchema,
  subject: z.enum(WORK_STALL_SUBJECTS),
  /** The ID of the stalled task, queue entry or queue. */
  subjectId: IdSchema,
  /** The stalled task, also for a queue entry; null for a queue. */
  taskId: IdSchema.nullable(),
  queueId: IdSchema.nullable(),
  /** The entry that holds the task in an open queue. */
  queueEntryId: IdSchema.nullable(),
  code: z.enum(WORK_STALL_CODES),
  /** Why the work stalled, in plain words. */
  reason: z.string().trim().min(1).max(WORK_STALL_REASON_MAX),
  /** When the work stopped moving. */
  since: TimestampSchema,
  /** When Bitig first noticed it. */
  detectedAt: TimestampSchema,
  updatedAt: TimestampSchema,
  /** When the work moved again; null while it is stalled. */
  clearedAt: TimestampSchema.nullable(),
});
export type WorkStall = z.output<typeof WorkStallSchema>;

/** A stall found in the current state, before it is stored. */
export type DetectedWorkStall = Omit<WorkStall, "id" | "detectedAt" | "updatedAt" | "clearedAt">;

const WORK_STALL_ACTIONS = ["restart", "skip", "remove"] as const;
export type WorkStallAction = (typeof WORK_STALL_ACTIONS)[number];

/** Stalls a restart of the subject itself cannot clear: the cause is another task or a missing host. */
const NOT_RESTARTABLE: ReadonlySet<WorkStallCode> = new Set<WorkStallCode>([
  "dependency_stalled",
  "dependency_not_started",
  "dependency_unmerged",
  "host_not_connected",
]);

/** The actions a person can take on a stall. */
export function workStallActions(
  stall: Pick<WorkStall, "code" | "subject" | "queueEntryId">,
): readonly WorkStallAction[] {
  const isAvailable: Readonly<Record<WorkStallAction, boolean>> = {
    restart: !NOT_RESTARTABLE.has(stall.code),
    skip: stall.subject !== "queue",
    remove: stall.queueEntryId !== null,
  };
  return WORK_STALL_ACTIONS.filter((action) => isAvailable[action]);
}
