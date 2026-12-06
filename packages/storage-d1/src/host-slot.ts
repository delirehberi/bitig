import { sql, type SQL } from "drizzle-orm";
import { DEFAULT_HOST_MAX_PARALLEL_RUNS } from "@bitig/core";

/**
 * Run states that protect an `agent_runs` row from being overwritten by a newer work-queue
 * reservation and keep cancelled queues active until stopped. Includes `limited` so a paused run
 * waiting on provider failover or reset is never clobbered.
 */
export const HOST_ACTIVE_STATES_SQL =
  "('queued','working','waiting_for_approval','waiting_subagent','limited','offline')";

/**
 * Run states that always occupy a host concurrency slot. Umbrella runs in `waiting_subagent` and
 * paused runs in `limited` are excluded so they do not hold a slot while idle.
 */
export const HOST_CAP_STATES_SQL = "('queued','working','waiting_for_approval','offline')";

/**
 * SQL predicate for an `agent_runs` alias `r` currently occupying a host concurrency slot:
 * always-counted states plus any `limited` run whose failover continuation lease is active
 * (`resume_at > ?` and the latest provider visit has `leasing: true`). Once the lease completes
 * or expires, the run stops counting against host occupancy automatically.
 */
export const HOST_SLOT_AGENT_RUN_PREDICATE_SQL =
  `(r.state IN ${HOST_CAP_STATES_SQL} OR (r.state = 'limited' AND r.resume_at > ? AND json_extract(r.provider_history, '$[#-1].leasing') = 1))`;

export interface HostFreeSlotInput {
  readonly orgId: string;
  readonly hostId: string;
  readonly excludeTaskId: string;
  readonly now: number;
}

/**
 * Atomic SQL predicate requiring host occupancy to be strictly below the host's configured
 * `max_parallel_runs` cap (or `DEFAULT_HOST_MAX_PARALLEL_RUNS` when unset). Shared with
 * `reserveWorkQueueLaunch` so work-queue reservations and `limited`-run resumptions never
 * oversubscribe the host.
 */
export function hostHasFreeSlotCondition(input: HostFreeSlotInput): SQL {
  const { orgId, hostId, excludeTaskId, now } = input;
  return sql`(
    (SELECT COUNT(*) FROM agent_runs r
      JOIN tasks t ON t.id = r.task_id
      JOIN projects p ON p.id = t.project_id
      WHERE p.org_id = ${orgId}
        AND COALESCE(r.host_id, ${hostId}) = ${hostId}
        AND r.task_id <> ${excludeTaskId}
        AND (
          r.state IN ('queued','working','waiting_for_approval','offline')
          OR (r.state = 'limited' AND r.resume_at > ${now} AND json_extract(r.provider_history, '$[#-1].leasing') = 1)
        ))
    + (SELECT COUNT(*) FROM project_t3_threads r
      LEFT JOIN projects p ON p.id = r.project_id
      WHERE COALESCE(p.org_id, r.org_id) = ${orgId}
        AND COALESCE(r.host_id, ${hostId}) = ${hostId}
        AND r.state IN ('queued','working','waiting_for_approval','offline'))
  ) < COALESCE(
    (SELECT max_parallel_runs FROM t3_connections WHERE id = ${hostId} AND org_id = ${orgId}),
    ${DEFAULT_HOST_MAX_PARALLEL_RUNS}
  )`;
}
