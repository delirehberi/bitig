import {
  canTransitionWorkQueueEntry,
  WORK_QUEUE_WAITING_REASON_MAX,
  type WorkQueueEntry,
  type WorkQueueEntryState,
} from "@bitig/core";
import { FINISHED_TASKS, now, queueStore, type WorkQueueDispatchDeps } from "./context";

/** A new waiting reason on the same state, or an allowed state transition. */
function changesEntry(entry: WorkQueueEntry, state: WorkQueueEntryState, waitingReason: string | null): boolean {
  if (entry.state === state) return entry.waitingReason !== waitingReason;
  return canTransitionWorkQueueEntry(entry.state, state);
}

export async function updateEntry(
  deps: WorkQueueDispatchDeps,
  entry: WorkQueueEntry,
  state: WorkQueueEntryState,
  reason: string | null = null,
): Promise<WorkQueueEntry> {
  const waitingReason = reason?.slice(0, WORK_QUEUE_WAITING_REASON_MAX) ?? null;
  if (!changesEntry(entry, state, waitingReason)) return entry;
  const at = now(deps);
  // Compare-and-set also permits changing a waiting reason without a state round trip.
  const result = await deps.db
    .prepare(
      `UPDATE work_queue_items SET state = ?, waiting_reason = ?, updated_at = ?
    WHERE id = ? AND state = ? AND updated_at = ? AND queue_id IN
      (SELECT id FROM work_queues WHERE org_id = ?)`,
    )
    .bind(state, waitingReason, at, entry.id, entry.state, Date.parse(entry.updatedAt), deps.orgId)
    .run();
  if (!result.meta.changes)
    return (await queueStore(deps).listEntries(entry.queueId)).find((item) => item.id === entry.id) ?? entry;
  const updated = { ...entry, state, waitingReason, updatedAt: new Date(at).toISOString() };
  await deps.t3.publishRealtime?.({ type: "work_queue_item.updated", entry: updated });
  return updated;
}

export async function runningEntry(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry): Promise<WorkQueueEntry> {
  if (entry.state === "waiting") entry = await updateEntry(deps, entry, "ready");
  if (entry.state === "ready") entry = await updateEntry(deps, entry, "running");
  return entry;
}

/**
 * Moves the entry of a finished task on: `merged` once the umbrella merged it (or right away
 * without an umbrella), then `done` once the umbrella task is done too. A finished umbrella counts
 * as having merged its children, so an entry whose merge was never reported cannot wait forever.
 */
export async function finishedTaskEntry(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry): Promise<WorkQueueEntry> {
  const umbrella = entry.umbrellaTaskId ? await deps.t3.storage.getTask(entry.umbrellaTaskId) : undefined;
  const umbrellaFinished = Boolean(umbrella && FINISHED_TASKS.has(umbrella.status));
  if (entry.umbrellaTaskId && !umbrellaFinished) {
    const child = await deps.t3.store.getAgentRunChild(entry.umbrellaTaskId, entry.taskId);
    if (!child?.mergedAt) return updateEntry(deps, entry, "running", "Waiting for umbrella merge");
  }
  const merged = await updateEntry(deps, entry, "merged");
  return !entry.umbrellaTaskId || umbrellaFinished ? updateEntry(deps, merged, "done") : merged;
}
