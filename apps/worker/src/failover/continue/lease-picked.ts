import type { AgentRun, PickAvailableModelResult } from "@bitig/core";
import { CONTINUATION_LEASE_MS } from "./constants";
import { iso, latestCheckpointAt, type FailoverDeps, type PlacedRun } from "./deps";
import { historyOf, nextVisit, withLease } from "./visits";

type PickedModel = Extract<PickAvailableModelResult, { available: true }>;

/** Appends a visit on the picked model and claims the lease and a host slot for it. */
export async function leasePicked(
  deps: FailoverDeps,
  run: PlacedRun,
  picked: PickedModel,
  now: number,
): Promise<AgentRun | undefined> {
  const switching =
    picked.selection.providerInstanceId !== run.providerInstanceId || picked.selection.model !== run.model;
  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  return deps.store.claimAgentRunFailover(
    run,
    {
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      ...(switching ? { failoverAttempt: (run.failoverAttempt ?? 0) + 1 } : {}),
      providerHistory: withLease([...historyOf(run), nextVisit(picked, now, run.headSha, checkpointAt)]),
      requireHostSlot: true,
    },
    now,
  );
}
