import { HOST_ACTIVE_STATES_SQL, HOST_CAP_STATES_SQL, HOST_SLOT_AGENT_RUN_PREDICATE_SQL } from "@bitig/storage-d1";
import type { WorkQueueEntry } from "@bitig/core";
import type { WorkQueueContext } from "./context";

export interface SlotReservation {
  readonly context: WorkQueueContext;
  readonly entry: WorkQueueEntry;
  readonly queueId: string;
  readonly runId: string;
  readonly taskId: string;
  readonly connection: { readonly id: string };
  readonly t3ProjectId: string;
  readonly marker: string;
  readonly launchingUmbrellaId: string;
  readonly cap: number;
  readonly at: number;
}

export async function insertSlotReservation(reservation: SlotReservation): Promise<D1Result> {
  const { context, entry, queueId, runId, taskId, connection, t3ProjectId, marker, launchingUmbrellaId, cap, at } =
    reservation;
  // A single SQL statement arbitrates the last slot. Include non-queue task runs, active failover
  // continuation leases, and project threads; exclude paused `limited` runs from occupancy while
  // protecting them from overwrite via `HOST_ACTIVE_STATES_SQL`.
  return context.db
    .prepare(
      `INSERT INTO agent_runs
    (id, task_id, host_id, t3_project_id, thread_id, state, workspace_strategy, started_at, updated_at)
    SELECT ?, ?, ?, ?, ?, 'queued', 'worktree', ?, ?
    WHERE (SELECT state FROM work_queues WHERE id = ? AND org_id = ?) = 'active'
      AND (SELECT COUNT(*) FROM agent_runs r JOIN tasks t ON t.id = r.task_id JOIN projects p ON p.id = t.project_id
        WHERE p.org_id = ? AND COALESCE(r.host_id, ?) = ? AND ${HOST_SLOT_AGENT_RUN_PREDICATE_SQL} AND r.task_id <> ?)
      + (SELECT COUNT(*) FROM project_t3_threads r LEFT JOIN projects p ON p.id = r.project_id
        WHERE COALESCE(p.org_id, r.org_id) = ? AND COALESCE(r.host_id, ?) = ? AND r.state IN ${HOST_CAP_STATES_SQL}) < ?
    ON CONFLICT(task_id) DO UPDATE SET id = excluded.id, host_id = excluded.host_id,
      t3_project_id = excluded.t3_project_id, thread_id = excluded.thread_id, state = 'queued',
      started_at = excluded.started_at, updated_at = excluded.updated_at
    WHERE agent_runs.state NOT IN ${HOST_ACTIVE_STATES_SQL}
      AND (agent_runs.started_at < ? OR (agent_runs.thread_id LIKE 'queued:%' AND agent_runs.state = 'failed'))`,
    )
    .bind(
      runId,
      taskId,
      connection.id,
      t3ProjectId,
      marker,
      at,
      at,
      queueId,
      context.orgId,
      context.orgId,
      connection.id,
      connection.id,
      at,
      launchingUmbrellaId,
      context.orgId,
      connection.id,
      connection.id,
      cap,
      Date.parse(entry.createdAt),
    )
    .run();
}
