import { isActiveAgentRunState } from "@bitig/core";
import { now, RESERVED_PREFIX, type WorkQueueDispatchDeps } from "./context";

/**
 * A reservation row only lives between the slot reservation and the queued launch request that
 * replaces it within the same request. One older than this was orphaned by a crashed isolate and
 * is released so it stops holding a host slot.
 */
const STALE_RESERVATION_MS = 10 * 60 * 1000;

/** Frees a slot reserved for a launch that failed before its queued request replaced it. */
export async function releaseWorkQueueReservation(deps: WorkQueueDispatchDeps, taskId: string): Promise<void> {
  const run = await deps.t3.store.getAgentRunByTaskId(taskId);
  if (!run?.threadId.startsWith(RESERVED_PREFIX) || !isActiveAgentRunState(run.state)) return;
  await deps.t3.store.updateAgentRunState(taskId, { state: "failed", now: now(deps) });
}

export async function releaseStaleReservations(deps: WorkQueueDispatchDeps): Promise<void> {
  await deps.db
    .prepare(
      `UPDATE agent_runs SET state = 'failed', updated_at = ?
    WHERE thread_id LIKE ? AND state = 'queued' AND updated_at < ? AND task_id IN
      (SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.org_id = ?)`,
    )
    .bind(now(deps), `${RESERVED_PREFIX}%`, now(deps) - STALE_RESERVATION_MS, deps.orgId)
    .run();
}
