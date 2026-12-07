import { HOST_ACTIVE_STATES_SQL } from "@bitig/storage-d1";
import type { T3ServiceDeps } from "../../t3/service";
import { queueStore, workQueueContext, type WorkQueueContext, type WorkQueueDispatchDeps } from "./context";
import { dispatchQueue } from "./dispatch-queue";
import { releaseStaleReservations } from "./reservations";

const ACTIVE_ENTRY_STATES_SQL = "('waiting','ready','running','merged')";

/**
 * Queues the dispatcher still has work on: active and paused queues with unfinished entries, and
 * cancelled queues that still hold unfinished entries or runs (child or queue umbrella) started
 * before the cancel. Finished history is never scanned again.
 */
async function listQueueIdsNeedingDispatch(deps: WorkQueueContext): Promise<Set<string>> {
  const rows = await deps.db
    .prepare(
      `SELECT q.id AS id FROM work_queues q WHERE q.org_id = ? AND (
      (q.state IN ('active', 'paused', 'cancelled') AND EXISTS (SELECT 1 FROM work_queue_items i
        WHERE i.queue_id = q.id AND i.state IN ${ACTIVE_ENTRY_STATES_SQL}))
      OR (q.state = 'active' AND NOT EXISTS (SELECT 1 FROM work_queue_items i
        WHERE i.queue_id = q.id AND i.state IN ${ACTIVE_ENTRY_STATES_SQL}))
      OR (q.state = 'cancelled' AND EXISTS (SELECT 1 FROM work_queue_items i JOIN agent_runs r
        ON r.task_id = i.task_id OR r.task_id = i.umbrella_task_id
        WHERE i.queue_id = q.id AND r.state IN ${HOST_ACTIVE_STATES_SQL}
          AND r.started_at >= q.created_at AND r.started_at <= q.updated_at)))`,
    )
    .bind(deps.orgId)
    .all<{ id: string }>();
  return new Set(rows.results.map((row) => row.id));
}

/** Cheap pre-check so ordinary requests skip the dispatcher when no queue has work. */
export async function hasWorkQueuesNeedingDispatch(deps: WorkQueueContext): Promise<boolean> {
  return (await listQueueIdsNeedingDispatch(deps)).size > 0;
}

export async function dispatchWorkQueues(deps: WorkQueueDispatchDeps): Promise<void> {
  const t3: T3ServiceDeps = { ...deps.t3, workQueue: { db: deps.db, orgId: deps.orgId }, dispatchingWorkQueue: true };
  await releaseStaleReservations(deps);
  const pending = await listQueueIdsNeedingDispatch(deps);
  if (pending.size === 0) return;
  for (const queue of await queueStore(deps).listQueues()) {
    if (!pending.has(queue.id)) continue;
    deps.signal?.throwIfAborted();
    try {
      await dispatchQueue({ ...deps, t3 }, queue);
    } catch (error) {
      console.error("work queue dispatch failed", { queueId: queue.id, error });
    }
  }
}

/**
 * Dispatch hook for T3 run changes and merge reports. It never throws: a dispatcher failure must
 * not fail the run update or merge report that triggered it (the cron retries).
 */
export async function dispatchWorkQueuesForT3(deps: T3ServiceDeps): Promise<void> {
  if (deps.dispatchingWorkQueue) return;
  try {
    const context = await workQueueContext(deps);
    if (context) await dispatchWorkQueues({ ...context, t3: deps });
  } catch (error: unknown) {
    console.error("work queue dispatch after a T3 change failed", { error });
  }
}
