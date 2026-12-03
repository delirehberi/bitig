/**
 * Continues a stopped run on another provider, in place (#BIT-297, plan sections 2 and 5).
 *
 * When a run stops on a usage limit, Bitig marks the provider `limited` on the host and moves the run
 * to the next provider at its level. On a temporary provider error it first retries the same provider
 * once after about 30 seconds; a second failure marks the provider `degraded` for 15 minutes and moves
 * the run. A run never moves back to a provider it has been on.
 *
 * When a provider answers "Requested entity was not found." (#BIT-336), a turn that failed at once on a
 * resumed session first gets one fresh session on the same model. Otherwise the provider is marked
 * `degraded` and the run moves without a same-model retry.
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
  PROVIDER_LABELS,
  ValidationError,
  classifyRunStop,
  inferProviderFamily,
  isSameT3ModelSelection,
  levelForSelection,
  listContinueModelOptions,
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
  type PickAvailableModelInput,
  type PickAvailableModelResult,
  type RunStopClassification,
  type RuntimeModel,
  type StorageProvider,
  type T3ContinueModelOption,
  type T3ModelSelection,
} from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import { relaunch, switchOrRelaunch } from "./relaunch";

/** Wait before the one same-provider retry after a temporary provider error. */
export const TRANSIENT_RETRY_DELAY_MS = 30_000;
/** How long a provider stays `degraded` after a second temporary error in a row. */
export const DEGRADED_COOLDOWN_MS = 15 * 60_000;
/** Limit window used when the stop text names no reset time. */
export const UNKNOWN_RESET_MS = 5 * 60 * 60_000;
/** How long a claimed switch or retry may take before the next poll repeats it. */
export const CONTINUATION_LEASE_MS = 60_000;
/** Failovers caused by provider errors allowed without progress; the next one asks a person. */
export const MAX_TRANSIENT_FAILOVERS = 3;

export const TRANSIENT_RETRY_PROMPT =
  "Continue where you left off. The last turn stopped because of a temporary provider error.";

const STOPPED_STATES: ReadonlySet<AgentRunState> = new Set(["failed", "stopped"]);

/** What happened on the provider a run left, as the start of a sentence. */
function describeLeaving(
  visit: Pick<AgentRunProviderVisit, "providerInstanceId" | "model">,
  reason: AgentRunFailoverReason,
): string {
  const family = inferProviderFamily(visit.providerInstanceId, visit.model);
  const provider = family ? PROVIDER_LABELS[family] : visit.providerInstanceId;
  switch (reason) {
    case "usage_limit":
      return `${label(visit)} hit its usage limit`;
    case "transient":
      return `${label(visit)} failed twice with a temporary provider error`;
    case "entity_not_found":
      return `${visit.model} not found on ${provider} ("Requested entity was not found.")`;
    case "stale_session":
      return `The resumed ${provider} session for ${visit.model} was not found ("Requested entity was not found.")`;
  }
}

/** The stop classes after which Bitig moves the run itself. */
function isFailoverClass(
  stopClass: RunStopClassification["class"] | undefined,
): stopClass is "usage_limit" | "transient" | "provider_entity_not_found" {
  return stopClass === "usage_limit" || stopClass === "transient" || stopClass === "provider_entity_not_found";
}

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
 * Whether failover handles this stop (a usage limit, a temporary provider error or a provider
 * `NOT_FOUND`). "Retry on the next level up" is not offered for these stops (plan section 7).
 */
export function isFailoverStop(
  run: Pick<AgentRun, "providerInstanceId" | "model">,
  stopText: string | undefined,
  now: number,
): boolean {
  return isFailoverClass(classifyStop(run, stopText, now)?.class);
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

/** What `pickAvailableModel` needs for a run, short of `preferred` and `exclude`. */
type PickInput = Omit<PickAvailableModelInput, "preferred" | "exclude">;

/**
 * Loads the run's level, the host's chain and its active health rows, or `undefined` when the
 * run's level is unknown (so no equivalent model can be picked).
 */
async function loadPickInput(deps: FailoverDeps, run: PlacedRun, projectId: string, now: number): Promise<PickInput | undefined> {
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
  return { levels, levelKey, providerOrder, modelLevels, unavailable, catalog, effort: readEffortOption(run.modelOptions) };
}

/**
 * The next model for a run that just left `current`. A provider the run has not been on comes
 * first, so the run never switches back while another provider can take it. Otherwise a provider it
 * has been on whose limit or cooldown window has ended gets a new attempt: the health ledger allows
 * one attempt per provider per window. When nothing is available, `until` is the nearest moment a
 * provider at the run's level or one up (including `current`) is available again.
 */
function pickNextProvider(
  input: PickInput,
  current: AgentRunProviderVisit,
  history: readonly AgentRunProviderVisit[],
): PickAvailableModelResult {
  const unvisited = pickAvailableModel({ ...input, exclude: history.map((visit) => visit.providerInstanceId) });
  if (unvisited.available) return unvisited;
  return pickAvailableModel({ ...input, preferred: selectionOf(current) });
}

const GIT_STATUS_HINT = "Run `git status` first, because the last turn may have left uncommitted edits.";

function continuePrompt(stopMessage: string): string {
  return `Continue where you left off. The previous provider stopped (${stopMessage}). ${GIT_STATUS_HINT}`;
}

function resumePrompt(stopMessage: string): string {
  return (
    `Continue where you left off. Bitig paused this run because ${stopMessage}; the provider is available again. ` +
    GIT_STATUS_HINT
  );
}

/** What a continuation step sends to the run's last provider visit. */
type ContinuationKind = "switch" | "retry" | "resume";

function withoutLease(visit: AgentRunProviderVisit): AgentRunProviderVisit {
  const copy: { -readonly [K in keyof AgentRunProviderVisit]: AgentRunProviderVisit[K] } = { ...visit };
  delete copy.leasing;
  return copy;
}

/** Marks the last visit as holding an in-flight continuation lease (occupies a host slot until `resumeAt`). */
function withLease(history: readonly AgentRunProviderVisit[]): AgentRunProviderVisit[] {
  return history.map((visit, index) => {
    const clean = withoutLease(visit);
    return index === history.length - 1 ? { ...clean, leasing: true } : clean;
  });
}

/** Strips the in-flight continuation lease flag once the step finishes or fails. */
function clearLease(history: readonly AgentRunProviderVisit[] | undefined): AgentRunProviderVisit[] | undefined {
  if (!history) return undefined;
  return history.map(withoutLease);
}

/**
 * Executes a continuation step whose lease (and host concurrency slot) has already been claimed.
 * On completion or failure the lease flag and `resumeAt` are cleared.
 */
async function executeLeasedContinuation(
  deps: FailoverDeps,
  leased: AgentRun,
  now: number,
  options?: { manual?: boolean | undefined },
): Promise<AgentRun> {
  const history = leased.providerHistory ?? [];
  const target = history.at(-1);
  if (!target) return leased;

  const previous = history.at(-2);
  const switching = target.providerInstanceId !== leased.providerInstanceId || target.model !== leased.model;
  const kind: ContinuationKind = switching ? "switch" : target.retriedAt ? "retry" : "resume";
  const handle = { hostId: leased.hostId, sessionId: leased.threadId };
  const stopMessage = previous?.leftReason
    ? describeLeaving(previous, previous.leftReason)
    : options?.manual
      ? "a person chose to continue on this model"
      : "a provider error";
  const clientRequestId = `failover:${leased.id}:${String(history.length)}:${String(Date.parse(target.retriedAt ?? target.startedAt))}`;
  try {
    if (target.freshSession && !target.sessionId) {
      return await relaunch(deps, leased, { target, selection: selectionOf(target), stopMessage, clientRequestId }, now);
    }
    if (switching) {
      const replacement = await switchOrRelaunch(deps, leased, { target, selection: selectionOf(target), stopMessage, clientRequestId }, now);
      if (replacement) return replacement;
    }
    await deps.runtime.send(handle, {
      prompt: kind === "switch" ? continuePrompt(stopMessage) : kind === "retry" ? TRANSIENT_RETRY_PROMPT : resumePrompt(stopMessage),
      // Stable per step, so repeating a step after an expired lease never posts the message twice.
      clientRequestId,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await requireHuman(
      deps,
      leased.taskId,
      `Bitig could not continue the run${switching ? ` on ${label(target)}` : ""}: ${detail.replace(/\.$/, "")}. ` +
        "Check the thread, then resume the task.",
    );
    return (
      (await deps.store.claimAgentRunFailover(
        leased,
        { state: "failed", resumeAt: null, providerHistory: clearLease(history) },
        now,
      )) ?? reread(deps, leased)
    );
  }

  const working = await deps.store.claimAgentRunFailover(
    leased,
    {
      state: "working",
      resumeAt: null,
      providerHistory: clearLease(history),
      ...(switching ? { selection: selectionOf(target), ...(target.levelKey ? { levelKey: target.levelKey } : {}) } : {}),
    },
    now,
  );
  await deps.storage.addComment({
    taskId: leased.taskId,
    authorType: "agent",
    author: deps.commentAuthor,
    body: options?.manual
      ? `Continued on ${label(target)}${target.levelKey ? ` at level ${target.levelKey}` : ""}.`
      : kind === "switch"
        ? `${stopMessage}. Continued in place on ${label(target)}${target.levelKey ? ` at level ${target.levelKey}` : ""}.`
        : kind === "retry"
          ? `${label(target)} stopped with a temporary provider error. Bitig retried it once on the same provider.`
          : `${label(target)} is available again. Bitig resumed the paused run on it.`,
  });
  return working ?? reread(deps, leased);
}

/**
 * Acquires a host concurrency slot and short continuation lease, then sends the continuation the
 * run's last provider visit stands for (#BIT-299, #BIT-300). If the host is at capacity, the run
 * stays `limited` so the next poll retries once a slot frees.
 */
async function performContinuation(deps: FailoverDeps, run: AgentRun, now: number): Promise<AgentRun> {
  const history = run.providerHistory ?? [];
  if (history.length === 0) return run;
  const leased = await deps.store.claimAgentRunFailover(
    run,
    { resumeAt: iso(now + CONTINUATION_LEASE_MS), providerHistory: withLease(history), requireHostSlot: true },
    now,
  );
  if (!leased) return reread(deps, run);
  return executeLeasedContinuation(deps, leased, now);
}

/**
 * Replaces a resumed provider session that no longer exists with a new one on the same model. The
 * fresh visit is stored before the host slot is claimed, so a full host only delays it.
 */
async function restartSession(
  deps: FailoverDeps,
  run: PlacedRun,
  history: readonly AgentRunProviderVisit[],
  visit: AgentRunProviderVisit,
  checkpointAt: string | undefined,
  now: number,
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
  if (!stop || (!isFailoverClass(stop.class) && stop.class !== "credit")) return undefined;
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
  if (progressed) {
    delete visit.retriedAt;
    delete visit.freshSession;
  }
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

  if (stop.class === "provider_entity_not_found" && !visit.freshSession) {
    const readout = await deps.runtime.readRun({ hostId: run.hostId, sessionId: run.threadId });
    if (readout.failedOnResume) return restartSession(deps, run, history, visit, checkpointAt, now);
  }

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

  history[index] = { ...visit, leftAt: iso(now), leftReason: reason };
  // Kept even when the run cannot move, so the stop stays recognisable as a failover stop.
  const recordLeft = (): Promise<AgentRun | undefined> =>
    deps.store.claimAgentRunFailover(run, { providerHistory: history }, now);

  // Counted with temporary errors: a model that stays missing must not be paused and resumed forever.
  const nextTransientFailovers = degraded ? transientFailovers + 1 : transientFailovers;
  if (nextTransientFailovers > MAX_TRANSIENT_FAILOVERS) {
    await recordLeft();
    await requireHuman(
      deps,
      run.taskId,
      `${describeLeaving(visit, reason)} after ${String(MAX_TRANSIENT_FAILOVERS)} provider ` +
        "switches without a new checkpoint or commit. Bitig stopped switching; check the providers, then resume the task.",
    );
    return undefined;
  }

  const pickInput = await loadPickInput(deps, run, task.projectId, now);
  if (!pickInput) {
    await recordLeft();
    await requireHuman(
      deps,
      run.taskId,
      `${describeLeaving(visit, reason)} (available again ${until}), and the run's level is unknown, ` +
        "so Bitig cannot pick an equivalent model. Resume the task when a provider is available.",
    );
    return undefined;
  }

  const picked = pickNextProvider(pickInput, visit, history);
  if (!picked.available) {
    // Every provider at the level and one up is out: Bitig owns the run until the nearest reset (#BIT-299).
    const resumeAt = picked.until ?? until;
    const paused = await deps.store.claimAgentRunFailover(
      run,
      { state: "limited", resumeAt, transientFailures: nextTransientFailovers, providerHistory: history },
      now,
    );
    if (!paused) return reread(deps, run);
    await deps.storage.addComment({
      taskId: run.taskId,
      authorType: "agent",
      author: deps.commentAuthor,
      body:
        `${describeLeaving(visit, reason)} (available again ${until}). No provider has a confirmed model at level ` +
        `${picked.levelKey} or one level up right now, so the run is paused until ${resumeAt}. Bitig resumes it then.`,
    });
    return paused;
  }

  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      failoverAttempt: (run.failoverAttempt ?? 0) + 1,
      transientFailures: nextTransientFailovers,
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
    { state: "limited", resumeAt: iso(now), transientFailures: nextTransientFailovers, providerHistory: history },
    now,
  );
  return waitingForSlot ?? reread(deps, run);
}

/** The visit a picked model starts, with the run's current progress as its baseline. */
function nextVisit(
  picked: Extract<PickAvailableModelResult, { available: true }>,
  now: number,
  headSha: string | null | undefined,
  checkpointAt: string | undefined,
): AgentRunProviderVisit {
  const options = picked.selection.options;
  return {
    providerInstanceId: picked.selection.providerInstanceId,
    model: picked.selection.model,
    ...(options && options.length > 0 ? { options: options.map((option) => ({ ...option })) } : {}),
    levelKey: picked.levelKey,
    startedAt: iso(now),
    ...baseline(headSha, checkpointAt),
  };
}

/**
 * Picks up a run paused until the nearest provider reset (#BIT-299). The provider it was on stays
 * first while it is available again; otherwise the chain is walked at the run's level and one up.
 * The run continues in place (or through the relaunch fallback), or waits again until the next
 * reset when the ledger still blocks every provider, e.g. because another task hit a limit meanwhile.
 */
async function resumePausedRun(deps: FailoverDeps, run: PlacedRun, left: AgentRunProviderVisit, projectId: string, now: number): Promise<AgentRun> {
  const pickInput = await loadPickInput(deps, run, projectId, now);
  if (!pickInput) {
    await requireHuman(
      deps,
      run.taskId,
      `Bitig cannot resume the paused run: its level is unknown, so no equivalent model can be picked. ` +
        "Pick a model, then resume the task.",
    );
    return (await deps.store.claimAgentRunFailover(run, { state: "failed", resumeAt: null }, now)) ?? reread(deps, run);
  }
  const picked = pickAvailableModel({ ...pickInput, preferred: selectionOf(left) });
  if (!picked.available) {
    const resumeAt = picked.until ?? iso(now + UNKNOWN_RESET_MS);
    return (await deps.store.claimAgentRunFailover(run, { resumeAt }, now)) ?? reread(deps, run);
  }
  const switching = picked.selection.providerInstanceId !== run.providerInstanceId || picked.selection.model !== run.model;
  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      ...(switching ? { failoverAttempt: (run.failoverAttempt ?? 0) + 1 } : {}),
      providerHistory: withLease([...historyOf(run), nextVisit(picked, now, run.headSha, checkpointAt)]),
      requireHostSlot: true,
    },
    now,
  );
  if (!leased) return reread(deps, run);
  return executeLeasedContinuation(deps, leased, now);
}

/**
 * Acts on a `limited` run whose `resumeAt` has passed: sends its scheduled retry or switch, repeats
 * one whose lease expired, or resumes a run that waited for every provider to come back (its last
 * provider has been left). A run whose task waits on a person or is no longer in progress is left alone.
 */
export async function resumeLimitedRun(deps: FailoverDeps, run: AgentRun): Promise<AgentRun> {
  if (run.state !== "limited" || !run.resumeAt) return run;
  const now = deps.now?.() ?? Date.now();
  if (Date.parse(run.resumeAt) > now) return run;
  const target = run.providerHistory?.at(-1);
  if (!target) return run;
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress" || task.needsHuman) return run;
  if (target.leftAt) return isPlaced(run) ? resumePausedRun(deps, run, target, task.projectId, now) : run;
  return performContinuation(deps, run, now);
}

/** Raised when a manual failover/continue action cannot acquire a host slot or the run changed concurrently. */
export class FailoverConflictError extends Error {
  override readonly name = "FailoverConflictError";
  readonly code = "failover_conflict";
}

export interface ResumeLimitedRunNowResult {
  readonly run: AgentRun;
  readonly resumed: boolean;
  readonly message?: string | undefined;
}

const CONTINUABLE_STATES: ReadonlySet<AgentRunState> = new Set(["limited", "failed", "stopped"]);

/**
 * Lists every confirmed model on the run's host at the run's level or above, annotated with live
 * provider health so the web UI can render the "Continue on …" picker (#BIT-301).
 */
export async function listRunContinueOptions(
  store: Pick<T3D1Store, "listRunLevels" | "getProjectRunSettings" | "providerFailover">,
  run: Pick<AgentRun, "hostId" | "providerInstanceId" | "model" | "levelKey">,
  projectId: string,
  now: number,
): Promise<T3ContinueModelOption[]> {
  if (!run.hostId) return [];
  const failover = store.providerFailover;
  const [modelLevels, health, levels, settings] = await Promise.all([
    failover.listModelLevels(run.hostId),
    failover.listActiveProviderHealth(run.hostId, now),
    store.listRunLevels({ hostId: run.hostId, now }),
    store.getProjectRunSettings(projectId),
  ]);
  const levelKey =
    run.levelKey ??
    (run.providerInstanceId && run.model
      ? levelForSelection(
          { providerInstanceId: run.providerInstanceId, model: run.model },
          modelLevels,
          settings?.defaultRunLevel,
        )
      : settings?.defaultRunLevel);
  const providerOrder = await failover.getHostProviderOrder(run.hostId, hostProviders(modelLevels, undefined));
  return listContinueModelOptions({ levels, levelKey, providerOrder, modelLevels, health });
}

/**
 * Implements "Resume now" (#BIT-301): tries `pickAvailableModel` immediately for a paused run (or
 * executes a waiting transient retry immediately), ignoring `resumeAt > now`.
 */
export async function resumeLimitedRunNow(
  deps: FailoverDeps,
  run: AgentRun,
): Promise<ResumeLimitedRunNowResult> {
  if (run.state !== "limited") {
    return { run, resumed: false, message: "This run is not paused or waiting to retry." };
  }
  const now = deps.now?.() ?? Date.now();
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress") {
    return { run, resumed: false, message: "Only in-progress tasks can be resumed." };
  }
  if (task.needsHuman) {
    return { run, resumed: false, message: "Resolve the open human request on this task before resuming." };
  }

  const target = run.providerHistory?.at(-1);
  if (target?.leasing && run.resumeAt && Date.parse(run.resumeAt) > now) {
    return { run, resumed: false, message: "A failover attempt is already in progress." };
  }

  if (target && !target.leftAt) {
    const history = run.providerHistory ?? [];
    const leased = await deps.store.claimAgentRunFailover(
      run,
      { resumeAt: iso(now + CONTINUATION_LEASE_MS), providerHistory: withLease(history), requireHostSlot: true },
      now,
    );
    if (!leased) {
      return {
        run: await reread(deps, run),
        resumed: false,
        message: "The host is at its concurrency limit right now. Bitig will resume once a slot opens.",
      };
    }
    const continued = await executeLeasedContinuation(deps, leased, now);
    return continued.state === "working"
      ? { run: continued, resumed: true }
      : { run: continued, resumed: false, message: "Could not resume the run. Check the latest task comment for details." };
  }

  if (!isPlaced(run)) {
    return { run, resumed: false, message: "This run has no recorded host or model." };
  }
  const pickInput = await loadPickInput(deps, run, task.projectId, now);
  if (!pickInput) {
    return {
      run,
      resumed: false,
      message: "The run's level is unknown, so Bitig cannot pick an equivalent model automatically. Use Continue on to choose a model.",
    };
  }
  const picked = pickAvailableModel({
    ...pickInput,
    ...(target ? { preferred: selectionOf(target) } : {}),
  });
  if (!picked.available) {
    const updated =
      picked.until && picked.until !== run.resumeAt
        ? ((await deps.store.claimAgentRunFailover(run, { resumeAt: picked.until }, now)) ?? (await reread(deps, run)))
        : run;
    return {
      run: updated,
      resumed: false,
      message: picked.until
        ? `No eligible provider is available yet (next reset at ${picked.until}).`
        : "No eligible provider is available right now.",
    };
  }
  const switching = picked.selection.providerInstanceId !== run.providerInstanceId || picked.selection.model !== run.model;
  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      ...(switching ? { failoverAttempt: (run.failoverAttempt ?? 0) + 1 } : {}),
      providerHistory: withLease([...historyOf(run), nextVisit(picked, now, run.headSha, checkpointAt)]),
      requireHostSlot: true,
    },
    now,
  );
  if (!leased) {
    return {
      run: await reread(deps, run),
      resumed: false,
      message: "The host is at its concurrency limit right now. Bitig will resume once a slot opens.",
    };
  }
  const continued = await executeLeasedContinuation(deps, leased, now);
  return continued.state === "working"
    ? { run: continued, resumed: true }
    : { run: continued, resumed: false, message: "Could not resume the run. Check the latest task comment for details." };
}

/**
 * Implements "Continue on …" (#BIT-301): switches/continues a paused or stopped run onto a
 * confirmed model at the run's level or above. Rejects unconfirmed or lower-level models.
 */
export async function continueRunOnModel(
  deps: FailoverDeps,
  run: AgentRun,
  selection: T3ModelSelection,
): Promise<AgentRun> {
  if (!CONTINUABLE_STATES.has(run.state)) {
    throw new ValidationError("continueRun", [
      {
        code: "custom",
        path: ["state"],
        message: `Cannot continue a run in state "${run.state}". Continue is available only for paused, failed, or stopped runs.`,
        input: run.state,
      },
    ]);
  }
  if (!isPlaced(run)) {
    throw new ValidationError("continueRun", [
      {
        code: "custom",
        path: ["hostId"],
        message: "This run has no recorded host or model and cannot be continued.",
        input: run.taskId,
      },
    ]);
  }
  const now = deps.now?.() ?? Date.now();
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress") {
    throw new ValidationError("continueRun", [
      {
        code: "custom",
        path: ["taskId"],
        message: "Only in-progress tasks can be continued.",
        input: run.taskId,
      },
    ]);
  }
  if (task.needsHuman) {
    throw new ValidationError("continueRun", [
      {
        code: "custom",
        path: ["needsHuman"],
        message: "Resolve the open human request on this task before continuing.",
        input: run.taskId,
      },
    ]);
  }

  const options = await listRunContinueOptions(deps.store, run, task.projectId, now);
  const matched =
    options.find((option) =>
      isSameT3ModelSelection(
        {
          providerInstanceId: option.providerInstanceId,
          model: option.model,
          ...(option.options ? { options: option.options } : {}),
        },
        selection,
      ),
    ) ??
    (!selection.options?.length
      ? options.find(
          (option) =>
            option.providerInstanceId === selection.providerInstanceId && option.model === selection.model,
        )
      : undefined);

  if (!matched) {
    throw new ValidationError("continueRun", [
      {
        code: "custom",
        path: ["selection"],
        message: "Selected model must be a confirmed model at the run's level or above.",
        input: selection,
      },
    ]);
  }

  const effectiveSelection: T3ModelSelection = {
    providerInstanceId: matched.providerInstanceId,
    model: matched.model,
    ...(matched.options && matched.options.length > 0
      ? { options: matched.options.map((option) => ({ ...option })) }
      : {}),
  };

  const history = historyOf(run).map(withoutLease);
  const lastIndex = history.length - 1;
  const last = history[lastIndex];
  if (last && !last.leftAt) {
    history[lastIndex] = { ...last, leftAt: iso(now) };
  }

  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const visit: AgentRunProviderVisit = {
    providerInstanceId: effectiveSelection.providerInstanceId,
    model: effectiveSelection.model,
    ...(effectiveSelection.options ? { options: effectiveSelection.options } : {}),
    levelKey: matched.levelKey,
    startedAt: iso(now),
    ...baseline(run.headSha, checkpointAt),
  };

  const switching =
    effectiveSelection.providerInstanceId !== run.providerInstanceId ||
    effectiveSelection.model !== run.model;

  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      ...(switching ? { failoverAttempt: (run.failoverAttempt ?? 0) + 1 } : {}),
      providerHistory: withLease([...history, visit]),
      requireHostSlot: true,
    },
    now,
  );
  if (!leased) {
    throw new FailoverConflictError(
      "Could not continue the run right now because the host is at its concurrency limit or the run state changed.",
    );
  }
  return executeLeasedContinuation(deps, leased, now, { manual: true });
}
