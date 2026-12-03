/**
 * Continues a stopped run on another provider, in place (#BIT-297, plan sections 2 and 5).
 *
 * When a run stops on a usage limit, Bitig marks the provider `limited` on the host and moves the run
 * to the next provider at its level. On a temporary provider error it first retries the same provider
 * once after about 30 seconds; a second failure marks the provider `degraded` for 15 minutes and moves
 * the run. A run never moves back to a provider it has been on.
 *
 * Every step is a compare-and-set on the run (`claimAgentRunFailover`), so the cron and concurrent
 * live polls act on a stop once. While Bitig owns a run between steps it is `limited` with `resumeAt`:
 * the time a scheduled retry is due, or the end of a short lease while a switch is in flight. A lease
 * that expires (the worker died mid-step) is picked up by the next poll, and the step is repeated with
 * the same idempotency key.
 *
 * Only the `AgentRuntime` interface is used to talk to the host.
 */

import {
  classifyRunStop,
  inferProviderFamily,
  levelForSelection,
  pickAvailableModel,
  readEffortOption,
  toTimestamp,
  type AgentRun,
  type AgentRunFailoverReason,
  type AgentRunProviderVisit,
  type AgentRunState,
  type AgentRuntime,
  type HostProviderInstance,
  type ModelLevelCandidate,
  type PickAvailableModelResult,
  type RunStopClassification,
  type RuntimeModel,
  type StorageProvider,
  type T3ModelSelection,
} from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import { switchOrRelaunch } from "./relaunch";

/** Wait before the one same-provider retry after a temporary provider error. */
export const TRANSIENT_RETRY_DELAY_MS = 30_000;
/** How long a provider stays `degraded` after a second temporary error in a row. */
export const DEGRADED_COOLDOWN_MS = 15 * 60_000;
/** Limit window used when the stop text names no reset time. */
export const UNKNOWN_RESET_MS = 5 * 60 * 60_000;
/** How long a claimed switch or retry may take before the next poll repeats it. */
export const CONTINUATION_LEASE_MS = 60_000;
/** Failovers caused by temporary errors allowed without progress; the next one asks a person. */
export const MAX_TRANSIENT_FAILOVERS = 3;

export const TRANSIENT_RETRY_PROMPT =
  "Continue where you left off. The last turn stopped because of a temporary provider error.";

const STOPPED_STATES: ReadonlySet<AgentRunState> = new Set(["failed", "stopped"]);

const REASON_TEXT: Readonly<Record<AgentRunFailoverReason, string>> = {
  usage_limit: "hit its usage limit",
  transient: "failed twice with a temporary provider error",
};

export interface FailoverDeps {
  store: Pick<
    T3D1Store,
    "claimAgentRunFailover" | "getAgentRunByTaskId" | "listRunLevels" | "getProjectRunSettings" | "providerFailover"
  >;
  storage: Pick<StorageProvider, "getTask" | "updateTask" | "addComment" | "getCheckpoints">;
  runtime: Pick<AgentRuntime, "capabilities" | "listModels" | "switchModel" | "send" | "launch" | "readRun" | "readContinuationContext">;
  /** Author of the comments Bitig records on the task. */
  commentAuthor: string;
  now?: (() => number) | undefined;
}

/** A run whose host, provider and model are known; failover needs all three. */
type PlacedRun = AgentRun & { hostId: string; providerInstanceId: string; model: string };

function isPlaced(run: AgentRun): run is PlacedRun {
  return Boolean(run.hostId && run.providerInstanceId && run.model);
}

function iso(epochMs: number): string {
  return toTimestamp(new Date(epochMs));
}

function classifyStop(
  run: Pick<AgentRun, "providerInstanceId" | "model">,
  stopText: string | undefined,
  now: number,
): RunStopClassification | undefined {
  if (!stopText) return undefined;
  const family = inferProviderFamily(run.providerInstanceId, run.model);
  return family ? classifyRunStop(stopText, family, new Date(now)) : undefined;
}

/**
 * Whether failover handles this stop (a usage limit or a temporary provider error). "Retry on the
 * next level up" is not offered for these stops (plan section 7).
 */
export function isFailoverStop(
  run: Pick<AgentRun, "providerInstanceId" | "model">,
  stopText: string | undefined,
  now: number,
): boolean {
  const stop = classifyStop(run, stopText, now);
  return stop?.class === "usage_limit" || stop?.class === "transient";
}

/**
 * Whether the run is Bitig's (`limited`) or stopped on a provider it left for a usage limit or a
 * temporary error. Used where the stop text is not at hand, e.g. the run profile.
 */
export function isFailoverRun(run: Pick<AgentRun, "state" | "providerInstanceId" | "model" | "providerHistory">): boolean {
  if (run.state === "limited") return true;
  const current = run.providerHistory?.findLast(
    (visit) => visit.providerInstanceId === run.providerInstanceId && visit.model === run.model,
  );
  return Boolean(current?.leftAt);
}

function label(visit: Pick<AgentRunProviderVisit, "providerInstanceId" | "model">): string {
  return `${visit.model} (${visit.providerInstanceId})`;
}

function selectionOf(visit: AgentRunProviderVisit): T3ModelSelection {
  return {
    providerInstanceId: visit.providerInstanceId,
    model: visit.model,
    ...(visit.options ? { options: visit.options.map((option) => ({ ...option })) } : {}),
  };
}

function baseline(headSha: string | null | undefined, checkpointAt: string | undefined): Partial<AgentRunProviderVisit> {
  return { ...(headSha ? { headSha } : {}), ...(checkpointAt ? { checkpointAt } : {}) };
}

/** The run's provider history, seeded with the provider it launched on. */
function historyOf(run: PlacedRun): AgentRunProviderVisit[] {
  if (run.providerHistory) return run.providerHistory.map((visit) => ({ ...visit }));
  return [
    {
      providerInstanceId: run.providerInstanceId,
      model: run.model,
      ...(run.modelOptions ? { options: run.modelOptions.map((option) => ({ ...option })) } : {}),
      ...(run.levelKey ? { levelKey: run.levelKey } : {}),
      startedAt: run.startedAt,
    },
  ];
}

/** A new checkpoint step or a new head commit since the visit's baseline. */
function madeProgress(visit: AgentRunProviderVisit, headSha: string | null | undefined, checkpointAt: string | undefined): boolean {
  if (headSha && headSha !== visit.headSha) return true;
  if (!checkpointAt) return false;
  return !visit.checkpointAt || Date.parse(checkpointAt) > Date.parse(visit.checkpointAt);
}

async function latestCheckpointAt(deps: FailoverDeps, taskId: string): Promise<string | undefined> {
  const checkpoints = await deps.storage.getCheckpoints(taskId);
  let latest: string | undefined;
  for (const checkpoint of checkpoints) {
    if (!latest || Date.parse(checkpoint.createdAt) > Date.parse(latest)) latest = checkpoint.createdAt;
  }
  return latest;
}

async function requireHuman(deps: FailoverDeps, taskId: string, message: string): Promise<void> {
  await deps.storage.updateTask(taskId, { needsHuman: message });
  await deps.storage.addComment({ taskId, body: message, authorType: "agent", author: deps.commentAuthor });
}

async function reread(deps: FailoverDeps, run: AgentRun): Promise<AgentRun> {
  return (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
}

async function loadCatalog(deps: FailoverDeps, hostId: string): Promise<RuntimeModel[] | undefined> {
  try {
    return await deps.runtime.listModels(hostId);
  } catch (error) {
    // Without the catalog a substitute keeps its mapped options; the failover itself can go on.
    console.warn("loading the host model catalog for run failover failed", error);
    return undefined;
  }
}

function hostProviders(
  modelLevels: readonly ModelLevelCandidate[],
  catalog: readonly RuntimeModel[] | undefined,
): HostProviderInstance[] {
  const providers = new Map<string, HostProviderInstance>();
  const add = (providerInstanceId: string, hint: string | undefined): void => {
    if (providers.has(providerInstanceId)) return;
    const family = inferProviderFamily(providerInstanceId, hint);
    if (family) providers.set(providerInstanceId, { providerInstanceId, family });
  };
  for (const model of catalog ?? []) add(model.providerInstanceId, model.driverKind);
  for (const entry of modelLevels) add(entry.providerInstanceId, entry.model);
  return [...providers.values()];
}

/**
 * The next model at the run's level (or one up) on a provider the run has not been on and that has
 * no active health row, so each provider gets at most one attempt per limit or cooldown window.
 */
async function pickNextProvider(
  deps: FailoverDeps,
  run: PlacedRun,
  projectId: string,
  history: readonly AgentRunProviderVisit[],
  now: number,
): Promise<PickAvailableModelResult | undefined> {
  const failover = deps.store.providerFailover;
  const [modelLevels, unavailable, levels, settings, catalog] = await Promise.all([
    failover.listModelLevels(run.hostId),
    failover.listActiveProviderHealth(run.hostId, now),
    deps.store.listRunLevels({ hostId: run.hostId, now }),
    deps.store.getProjectRunSettings(projectId),
    loadCatalog(deps, run.hostId),
  ]);
  const levelKey = run.levelKey ?? levelForSelection(run, modelLevels, settings?.defaultRunLevel);
  if (!levelKey) return undefined;
  const providerOrder = await failover.getHostProviderOrder(run.hostId, hostProviders(modelLevels, catalog));
  return pickAvailableModel({
    levels,
    levelKey,
    providerOrder,
    modelLevels,
    unavailable,
    catalog,
    effort: readEffortOption(run.modelOptions),
    exclude: history.map((visit) => visit.providerInstanceId),
  });
}

function continuePrompt(stopMessage: string): string {
  return (
    `Continue where you left off. The previous provider stopped (${stopMessage}). ` +
    "Run `git status` first, because the last turn may have left uncommitted edits."
  );
}

/**
 * Sends the continuation the run's last provider visit stands for: a switch to that provider plus
 * a continue message, or (when the run is already on it) the one same-provider retry.
 */
async function performContinuation(deps: FailoverDeps, run: AgentRun, now: number): Promise<AgentRun> {
  const history = run.providerHistory ?? [];
  const target = history.at(-1);
  if (!target) return run;
  const leased = await deps.store.claimAgentRunFailover(run, { resumeAt: iso(now + CONTINUATION_LEASE_MS) }, now);
  if (!leased) return reread(deps, run);

  const previous = history.at(-2);
  const switching = target.providerInstanceId !== run.providerInstanceId || target.model !== run.model;
  const handle = { hostId: run.hostId, sessionId: run.threadId };
  const stopMessage = previous?.leftReason ? `${label(previous)} ${REASON_TEXT[previous.leftReason]}` : "a provider error";
  const clientRequestId = `failover:${run.id}:${String(history.length)}:${String(Date.parse(target.retriedAt ?? target.startedAt))}`;
  try {
    if (switching) {
      const replacement = await switchOrRelaunch(deps, leased, { target, selection: selectionOf(target), stopMessage, clientRequestId }, now);
      if (replacement) return replacement;
    }
    await deps.runtime.send(handle, {
      prompt: switching ? continuePrompt(stopMessage) : TRANSIENT_RETRY_PROMPT,
      // Stable per step, so repeating a step after an expired lease never posts the message twice.
      clientRequestId,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await requireHuman(
      deps,
      run.taskId,
      `Bitig could not continue the run${switching ? ` on ${label(target)}` : ""}: ${detail.replace(/\.$/, "")}. ` +
        "Check the thread, then resume the task.",
    );
    return (await deps.store.claimAgentRunFailover(leased, { state: "failed", resumeAt: null }, now)) ?? reread(deps, leased);
  }

  const working = await deps.store.claimAgentRunFailover(
    leased,
    {
      state: "working",
      resumeAt: null,
      ...(switching ? { selection: selectionOf(target), ...(target.levelKey ? { levelKey: target.levelKey } : {}) } : {}),
    },
    now,
  );
  await deps.storage.addComment({
    taskId: run.taskId,
    authorType: "agent",
    author: deps.commentAuthor,
    body: switching
      ? `${stopMessage}. Continued in place on ${label(target)}${target.levelKey ? ` at level ${target.levelKey}` : ""}.`
      : `${label(target)} stopped with a temporary provider error. Bitig retried it once on the same provider.`,
  });
  return working ?? reread(deps, leased);
}

/**
 * Handles a run that just stopped. Resolves to the run when failover took it over, so the caller
 * skips the normal stop handling (work-queue failure, umbrella hand-back), or `undefined` when the
 * normal stop handling applies: other stops, `credit` (which asks a person), `provider_sign_in`
 * (the existing reconnect path), and every case that ends with `needsHuman`.
 */
export async function continueAfterStop(
  deps: FailoverDeps,
  run: AgentRun,
  stopText: string | undefined,
): Promise<AgentRun | undefined> {
  if (!STOPPED_STATES.has(run.state) || !isPlaced(run)) return undefined;
  const now = deps.now?.() ?? Date.now();
  const stop = classifyStop(run, stopText, now);
  if (stop?.class !== "usage_limit" && stop?.class !== "transient" && stop?.class !== "credit") return undefined;
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress" || task.needsHuman) return undefined;
  if (stop.class === "credit") {
    await requireHuman(deps, run.taskId, `${stop.message} Add credit or pick another model, then resume the task.`);
    return undefined;
  }

  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const history = historyOf(run);
  const index = history.length - 1;
  const last = history[index];
  if (!last) return undefined;
  const progressed = madeProgress(last, run.headSha, checkpointAt);
  // Progress starts a new baseline: the retry is available again and the loop guard resets.
  const visit: AgentRunProviderVisit = progressed ? { ...last, ...baseline(run.headSha, checkpointAt) } : last;
  if (progressed) delete visit.retriedAt;
  const transientFailovers = progressed ? 0 : (run.transientFailures ?? 0);

  if (stop.class === "transient" && !visit.retriedAt) {
    history[index] = { ...visit, retriedAt: iso(now) };
    const waiting = await deps.store.claimAgentRunFailover(
      run,
      {
        state: "limited",
        resumeAt: iso(now + TRANSIENT_RETRY_DELAY_MS),
        transientFailures: transientFailovers,
        providerHistory: history,
      },
      now,
    );
    return waiting ?? reread(deps, run);
  }

  const reason: AgentRunFailoverReason = stop.class;
  const until = stop.resetAt ?? iso(now + (reason === "transient" ? DEGRADED_COOLDOWN_MS : UNKNOWN_RESET_MS));
  await deps.store.providerFailover.recordProviderHealth({
    hostId: run.hostId,
    providerInstanceId: run.providerInstanceId,
    status: reason === "transient" ? "degraded" : "limited",
    untilSource: stop.resetAt ? "parsed" : "default",
    reason: stop.message,
    until: Date.parse(until),
    now,
  });

  history[index] = { ...visit, leftAt: iso(now), leftReason: reason };
  // Kept even when the run cannot move, so the stop stays recognisable as a failover stop.
  const recordLeft = (): Promise<AgentRun | undefined> =>
    deps.store.claimAgentRunFailover(run, { providerHistory: history }, now);

  const nextTransientFailovers = reason === "transient" ? transientFailovers + 1 : transientFailovers;
  if (nextTransientFailovers > MAX_TRANSIENT_FAILOVERS) {
    await recordLeft();
    await requireHuman(
      deps,
      run.taskId,
      `${label(visit)} failed with a temporary provider error after ${String(MAX_TRANSIENT_FAILOVERS)} provider ` +
        "switches without a new checkpoint or commit. Bitig stopped switching; check the providers, then resume the task.",
    );
    return undefined;
  }

  const picked = await pickNextProvider(deps, run, task.projectId, history, now);
  if (!picked?.available) {
    await recordLeft();
    const level = picked?.levelKey ?? run.levelKey;
    await requireHuman(
      deps,
      run.taskId,
      `${label(visit)} ${REASON_TEXT[reason]} (available again ${until}), and ` +
        (picked
          ? `no other provider has a confirmed model at level ${level ?? "unknown"} or one level up${picked.until ? ` until ${picked.until}` : ""}.`
          : "the run's level is unknown, so Bitig cannot pick an equivalent model.") +
        " Resume the task when a provider is available.",
    );
    return undefined;
  }

  const options = picked.selection.options;
  history.push({
    providerInstanceId: picked.selection.providerInstanceId,
    model: picked.selection.model,
    ...(options && options.length > 0 ? { options: options.map((option) => ({ ...option })) } : {}),
    levelKey: picked.levelKey,
    startedAt: iso(now),
    ...baseline(run.headSha, checkpointAt),
  });
  const claimed = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now),
      failoverAttempt: (run.failoverAttempt ?? 0) + 1,
      transientFailures: nextTransientFailovers,
      providerHistory: history,
    },
    now,
  );
  if (!claimed) return reread(deps, run);
  const continued = await performContinuation(deps, claimed, now);
  return continued.state === "failed" ? undefined : continued;
}

/**
 * Acts on a `limited` run whose `resumeAt` has passed: sends its scheduled retry or switch, or
 * repeats one whose lease expired. A run waiting for every provider to come back is left alone
 * (its last provider has already been left), as is a run whose task waits on a person.
 */
export async function resumeLimitedRun(deps: FailoverDeps, run: AgentRun): Promise<AgentRun> {
  if (run.state !== "limited" || !run.resumeAt) return run;
  const now = deps.now?.() ?? Date.now();
  if (Date.parse(run.resumeAt) > now) return run;
  const target = run.providerHistory?.at(-1);
  if (!target || target.leftAt) return run;
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress" || task.needsHuman) return run;
  return performContinuation(deps, run, now);
}
