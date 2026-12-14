import { env } from "cloudflare:workers";
import { type AgentRun, type DetectedWorkStall, detectWorkStalls, type WorkStall } from "@bitig/core";
import { D1WorkStallStore } from "@bitig/storage-d1";
import { parseConfig } from "../config";
import { currentTime, type T3ServiceDeps } from "../t3/service/deps";
import { workQueueContext } from "../work-queue/dispatcher";
import { loadWorkStallSnapshot, type WorkStallDeps, workStallThresholds } from "./snapshot";

export interface SyncWorkStallsOptions {
  /** Reads missing details of stalled runs and resolves to the runs it updated. */
  readonly refreshRuns?:
    ((stalls: readonly DetectedWorkStall[], runs: readonly AgentRun[]) => Promise<readonly AgentRun[]>) | undefined;
}

async function publishStalls(deps: WorkStallDeps, stalls: readonly WorkStall[]): Promise<void> {
  for (const stall of stalls) await deps.t3.publishRealtime?.({ type: "work_stall.updated", stall });
}

/**
 * Detects the organisation's stalled work, stores it and publishes what changed (#BIT-456). It only
 * records: restarting, skipping or removing work stays with a person.
 */
export async function syncWorkStalls(deps: WorkStallDeps, { refreshRuns }: SyncWorkStallsOptions = {}): Promise<void> {
  const now = currentTime(deps.t3);
  const store = new D1WorkStallStore(deps.db, deps.orgId);
  const open = await store.listOpen();
  const snapshot = await loadWorkStallSnapshot(deps, open, now);
  const detected = detectWorkStalls(snapshot);
  const refreshed = new Map((await refreshRuns?.(detected, snapshot.runs))?.map((run) => [run.id, run]));
  const runs = snapshot.runs.map((run) => refreshed.get(run.id) ?? run);
  const stalls = refreshed.size > 0 ? detectWorkStalls({ ...snapshot, runs }) : detected;
  await publishStalls(deps, await store.sync(open, stalls, now));
}

/**
 * Detection after a run changed state. The queue dispatcher and the cron skip it, because the cron
 * detects once at its end. It never throws: the run change that triggered it already succeeded.
 */
export async function syncWorkStallsAfterRunChange(t3: T3ServiceDeps): Promise<void> {
  if (t3.dispatchingWorkQueue) return;
  try {
    const context = await workQueueContext(t3);
    if (context) await syncWorkStalls({ ...context, t3, thresholds: workStallThresholds(parseConfig(env)) });
  } catch (error) {
    console.error("stall detection after a run change failed", { error });
  }
}
