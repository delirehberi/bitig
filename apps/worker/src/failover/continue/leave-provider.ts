import {
  listUnconfiguredCandidates,
  type AgentRun,
  type AgentRunFailoverReason,
  type AgentRunProviderVisit,
  type PickAvailableModelResult,
  type RunStopClassification,
  type UnconfiguredModelCandidate,
} from "@bitig/core";
import { CONTINUATION_LEASE_MS, DEGRADED_COOLDOWN_MS, MAX_TRANSIENT_FAILOVERS, UNKNOWN_RESET_MS } from "./constants";
import { iso, requireHuman, reread, type FailoverDeps, type PlacedRun } from "./deps";
import { executeLeasedContinuation } from "./execute";
import { loadPickInput, pickNextProvider } from "./picking";
import { describeLeaving } from "./stop";
import type { Stopped } from "./stopped-run";
import { nextVisit, withLease } from "./visits";

type FailoverClass = "usage_limit" | "transient" | "provider_entity_not_found";

/** The run after it left its provider, before another one is picked. */
interface Departure {
  readonly history: AgentRunProviderVisit[];
  readonly visit: AgentRunProviderVisit;
  readonly checkpointAt: string | undefined;
  readonly reason: AgentRunFailoverReason;
  readonly until: string;
  readonly transientFailures: number;
  readonly now: number;
}

/** Marks the provider limited or degraded on the host and closes the visit. */
async function recordDeparture(
  deps: FailoverDeps,
  run: PlacedRun,
  { stop, stopped }: { stop: RunStopClassification & { class: FailoverClass }; stopped: Stopped },
): Promise<Departure> {
  const { visit, now, checkpointAt, transientFailovers } = stopped;
  const reason: AgentRunFailoverReason = stop.class === "provider_entity_not_found" ? "entity_not_found" : stop.class;
  const degraded = reason !== "usage_limit";
  const until = stop.resetAt ?? iso(now + (degraded ? DEGRADED_COOLDOWN_MS : UNKNOWN_RESET_MS));
  await deps.store.providerFailover.recordProviderHealth({
    hostId: run.hostId,
    providerInstanceId: run.providerInstanceId,
    status: degraded ? "degraded" : "limited",
    untilSource: stop.resetAt ? "parsed" : "default",
    reason: reason === "entity_not_found" ? `${describeLeaving(visit, reason)}.` : stop.message,
    until: Date.parse(until),
    now,
  });
  return {
    history: [...stopped.history.slice(0, -1), { ...visit, leftAt: iso(now), leftReason: reason }],
    visit,
    checkpointAt,
    reason,
    until,
    // Counted with temporary errors: a model that stays missing must not be paused and resumed forever.
    transientFailures: degraded ? transientFailovers + 1 : transientFailovers,
    now,
  };
}

/** Records the departure, so the stop stays recognisable as a failover stop, and asks a person. */
async function giveUp(
  deps: FailoverDeps,
  run: PlacedRun,
  { departure, message }: { departure: Departure; message: string },
): Promise<undefined> {
  await deps.store.claimAgentRunFailover(run, { providerHistory: departure.history }, departure.now);
  await requireHuman(deps, run.taskId, message);
  return undefined;
}

/** The comment that proposes unconfigured models to a person. Nothing is launched on them (#BIT-421). */
function proposalText(candidates: readonly UnconfiguredModelCandidate[]): string {
  if (candidates.length === 0) return "";
  const listed = candidates.map((candidate) => `${candidate.label} (${candidate.providerInstanceId})`).join(", ");
  const [proposed] = candidates;
  return (
    ` Host-available models with no confirmed level, not launched (cost and suitability unknown): ${listed}.` +
    ` Proposed: ${proposed?.label ?? ""}. To use one, confirm it at a run level in the model-level grid;` +
    " Bitig then picks it through the normal failover."
  );
}

/**
 * Every provider at the level and one up is out: Bitig owns the run until the nearest reset (#BIT-299).
 * The pause stays on configured models; unconfigured host models are only proposed in the comment (#BIT-421).
 */
async function pauseUntilReset(
  deps: FailoverDeps,
  run: PlacedRun,
  {
    departure,
    picked,
    candidates,
  }: {
    departure: Departure;
    picked: Extract<PickAvailableModelResult, { available: false }>;
    candidates: readonly UnconfiguredModelCandidate[];
  },
): Promise<AgentRun> {
  const { history, visit, reason, until, transientFailures, now } = departure;
  const resumeAt = picked.until ?? until;
  const paused = await deps.store.claimAgentRunFailover(
    run,
    { state: "limited", resumeAt, transientFailures, providerHistory: history },
    now,
  );
  if (!paused) return reread(deps, run);
  await deps.storage.addComment({
    taskId: run.taskId,
    authorType: "agent",
    author: deps.commentAuthor,
    body:
      `${describeLeaving(visit, reason)} (available again ${until}). No provider has a confirmed model at level ` +
      `${picked.levelKey} or one level up right now, so the run is paused until ${resumeAt}. Bitig resumes it then.` +
      proposalText(candidates),
  });
  return paused;
}

async function moveToPicked(
  deps: FailoverDeps,
  run: PlacedRun,
  { departure, picked }: { departure: Departure; picked: Extract<PickAvailableModelResult, { available: true }> },
): Promise<AgentRun | undefined> {
  const { history, checkpointAt, transientFailures, now } = departure;
  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      failoverAttempt: (run.failoverAttempt ?? 0) + 1,
      transientFailures,
      providerHistory: withLease([...history, nextVisit(picked, now, run.headSha, checkpointAt)]),
      requireHostSlot: true,
    },
    now,
  );
  if (leased) {
    const continued = await executeLeasedContinuation(deps, leased, now);
    return continued.state === "failed" ? undefined : continued;
  }
  // Host is at capacity (or run changed concurrently): pause as `limited` without committing the
  // target provider yet so `resumePausedRun` picks a fresh available provider once a slot opens.
  const waitingForSlot = await deps.store.claimAgentRunFailover(
    run,
    { state: "limited", resumeAt: iso(now), transientFailures, providerHistory: history },
    now,
  );
  return waitingForSlot ?? reread(deps, run);
}

/** Leaves the stopped provider and moves, pauses or hands the run to a person. */
export async function leaveProvider(
  deps: FailoverDeps,
  run: PlacedRun,
  input: { stop: RunStopClassification & { class: FailoverClass }; stopped: Stopped; projectId: string },
): Promise<AgentRun | undefined> {
  const departure = await recordDeparture(deps, run, input);
  const { visit, reason, until, history, now } = departure;
  if (departure.transientFailures > MAX_TRANSIENT_FAILOVERS) {
    return giveUp(deps, run, {
      departure,
      message:
        `${describeLeaving(visit, reason)} after ${String(MAX_TRANSIENT_FAILOVERS)} provider ` +
        "switches without a new checkpoint or commit. Bitig stopped switching; check the providers, then resume the task.",
    });
  }

  const pickInput = await loadPickInput(deps, run, input.projectId, now);
  if (!pickInput) {
    return giveUp(deps, run, {
      departure,
      message:
        `${describeLeaving(visit, reason)} (available again ${until}), and the run's level is unknown, ` +
        "so Bitig cannot pick an equivalent model. Resume the task when a provider is available.",
    });
  }

  const picked = pickNextProvider(pickInput, visit, history);
  if (!picked.available) {
    const candidates = listUnconfiguredCandidates({
      catalog: pickInput.catalog ?? [],
      modelLevels: pickInput.modelLevels,
      unavailable: pickInput.unavailable,
      providerOrder: pickInput.providerOrder,
    });
    return pauseUntilReset(deps, run, { departure, picked, candidates });
  }
  return moveToPicked(deps, run, { departure, picked });
}
