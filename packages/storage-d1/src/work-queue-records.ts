import {
  T3ModelSelectionSchema,
  ValidationError,
  WorkQueueEntrySchema,
  WorkQueueSchema,
  parseOrThrow,
  toTimestamp,
  type T3ModelSelection,
  type WorkQueue,
  type WorkQueueEntry,
} from "@bitig/core";
import type { WorkQueueItemRecord, WorkQueueRecord } from "./schema";

/** Converts a stored epoch-ms column to the domain's ISO 8601 timestamp. */
export function isoAt(epochMs: number): string {
  return toTimestamp(new Date(epochMs));
}

function parseStoredSelection(raw: string | null): T3ModelSelection | null {
  if (raw === null) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch (error: unknown) {
    throw new ValidationError(
      "work queue entry selection",
      [{ code: "custom", message: "stored selection is not valid JSON", path: [] }],
      { cause: error },
    );
  }
  return parseOrThrow(T3ModelSelectionSchema, decoded, "work queue entry selection");
}

export function toWorkQueue(row: WorkQueueRecord): WorkQueue {
  return parseOrThrow(
    WorkQueueSchema,
    {
      id: row.id,
      orgId: row.orgId,
      createdBy: row.createdBy,
      prompt: row.prompt,
      state: row.state,
      createdAt: isoAt(row.createdAt),
      updatedAt: isoAt(row.updatedAt),
    },
    "work queue",
  );
}

export function toWorkQueueEntry(row: WorkQueueItemRecord): WorkQueueEntry {
  return parseOrThrow(
    WorkQueueEntrySchema,
    {
      id: row.id,
      queueId: row.queueId,
      taskId: row.taskId,
      position: row.position,
      lane: row.lane,
      state: row.state,
      waitingReason: row.waitingReason,
      resolvedSelection: parseStoredSelection(row.resolvedSelection),
      umbrellaTaskId: row.umbrellaTaskId,
      createdAt: isoAt(row.createdAt),
      updatedAt: isoAt(row.updatedAt),
    },
    "work queue entry",
  );
}
