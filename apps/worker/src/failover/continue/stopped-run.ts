import type { AgentRun, AgentRunProviderVisit } from "@bitig/core";
import { TRANSIENT_RETRY_DELAY_MS } from "./constants";
import { iso, latestCheckpointAt, reread, type FailoverDeps, type PlacedRun } from "./deps";
import { performContinuation } from "./execute";
import { baseline, historyOf, madeProgress } from "./visits";

/** The provider visit a run stopped on, with the loop-guard counter that applies to it. */
export interface Stopped {
  readonly history: AgentRunProviderVisit[];
  readonly visit: AgentRunProviderVisit;
  readonly checkpointAt: string | undefined;
  readonly transientFailovers: number;
  readonly now: number;
}

export async function readStoppedVisit(
  deps: FailoverDeps,
  run: PlacedRun,
  now: number,
): Promise<Stopped | undefined> {
  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const history = historyOf(run);
  const last = history.at(-1);
  if (!last) return undefined;
  const progressed = madeProgress(last, run.headSha, checkpointAt);
  // Progress starts a new baseline: the retry is available again and the loop guard resets.
  const visit: AgentRunProviderVisit = progressed ? { ...last, ...baseline(run.headSha, checkpointAt) } : last;
  if (progressed) {
    delete visit.retriedAt;
    delete visit.freshSession;
  }
  const transientFailovers = progressed ? 0 : (run.transientFailures ?? 0);
  return { history, visit, checkpointAt, transientFailovers, now };
}

/** Schedules the one same-provider retry after a temporary error. */
export async function scheduleRetry(
  deps: FailoverDeps,
  run: PlacedRun,
  { history, visit, transientFailovers, now }: Stopped,
): Promise<AgentRun> {
  const waiting = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now + TRANSIENT_RETRY_DELAY_MS),
      transientFailures: transientFailovers,
      providerHistory: [...history.slice(0, -1), { ...visit, retriedAt: iso(now) }],
    },
    now,
  );
  return waiting ?? reread(deps, run);
}

/**
 * Replaces a resumed provider session that no longer exists with a new one on the same model. The
 * fresh visit is stored before the host slot is claimed, so a full host only delays it.
 */
export async function restartSession(
  deps: FailoverDeps,
  run: PlacedRun,
  { history, visit, checkpointAt, now }: Stopped,
): Promise<AgentRun | undefined> {
  const fresh: AgentRunProviderVisit = {
    providerInstanceId: visit.providerInstanceId,
    model: visit.model,
    ...(visit.options ? { options: visit.options } : {}),
    ...(visit.levelKey ? { levelKey: visit.levelKey } : {}),
    startedAt: iso(now),
    freshSession: true,
    ...baseline(run.headSha, checkpointAt),
  };
  const waiting = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now),
      providerHistory: [...history.slice(0, -1), { ...visit, leftAt: iso(now), leftReason: "stale_session" }, fresh],
    },
    now,
  );
  if (!waiting) return reread(deps, run);
  const continued = await performContinuation(deps, waiting, now);
  return continued.state === "failed" ? undefined : continued;
}
