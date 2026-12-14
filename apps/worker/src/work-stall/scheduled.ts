import type { RealtimeEvent } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { resolveScheduledT3Fetch } from "../background";
import { parseConfig } from "../config";
import { publishRealtimeEvent } from "../realtime";
import { readMissingEndReasons } from "./end-reasons";
import { workStallThresholds } from "./snapshot";
import { syncWorkStalls } from "./sync";

/** Organisations with work that can stall, or with a stored stall that may have cleared. */
const ORGANISATIONS_SQL = `SELECT org_id FROM work_queues WHERE state IN ('active', 'paused')
  UNION SELECT org_id FROM work_stalls WHERE cleared_at IS NULL
  UNION SELECT p.org_id FROM agent_runs r JOIN tasks t ON t.id = r.task_id JOIN projects p ON p.id = t.project_id
    WHERE t.status = 'in_progress'`;

export interface ScheduledWorkStallOptions {
  readonly fetchFn?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * Detects stalled work in every organisation, as the last step of the frequent cron tick (#BIT-456), so
 * it sees run states and queues that were just brought up to date. An organisation's failure is logged
 * and does not stop the others.
 */
export async function runScheduledWorkStallSweep(env: Env, options: ScheduledWorkStallOptions = {}): Promise<void> {
  const config = parseConfig(env);
  if (!config.T3_ENCRYPTION_KEY) return;
  const organisations = await env.DB.prepare(ORGANISATIONS_SQL).all<{ org_id: string }>();
  const fetchFn = options.fetchFn ?? resolveScheduledT3Fetch(config);
  const now = options.now ?? Date.now;
  for (const { org_id: orgId } of organisations.results) {
    const store = new T3D1Store(env.DB, orgId);
    const t3 = {
      store,
      now,
      publishRealtime: (event: RealtimeEvent) => publishRealtimeEvent(env, event, orgId),
    };
    const readDeps = { store, encryptionKey: config.T3_ENCRYPTION_KEY, fetchFn, now: now() };
    try {
      await syncWorkStalls(
        { db: env.DB, orgId, t3, thresholds: workStallThresholds(config) },
        { refreshRuns: (stalls, runs) => readMissingEndReasons(readDeps, stalls, runs) },
      );
    } catch (error) {
      console.error("scheduled stall detection failed", { orgId, error });
    }
  }
}
