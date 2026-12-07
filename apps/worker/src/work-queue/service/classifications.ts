import type { WorkQueueClassification } from "@bitig/core";

/** Classifications that are put on the queue at confirm time. */
export const QUEUEABLE_CLASSIFICATIONS: ReadonlySet<WorkQueueClassification> = new Set(["ready", "after_queued_task"]);
/** Classifications that get a level, model and effort in the preview. */
export const ROUTABLE_CLASSIFICATIONS: ReadonlySet<WorkQueueClassification> = new Set([
  "ready",
  "after_queued_task",
  "needs_approval",
]);
