import {
  isActiveAgentRunState,
  isRepresentativeWorkQueueEntry,
  type AgentRun,
  type Task,
  type WorkQueueEntry,
} from "@bitig/core";
import { ALL_PROVIDERS_AT_LIMIT_PREFIX, formatAllProvidersAtLimit } from "../provider-wait";
import {
  FINISHED_TASKS,
  isFailedQueuedLaunch,
  ownsRun,
  queueStore,
  RESERVED_PREFIX,
  TERMINAL_ENTRIES,
  type WorkQueueDispatchDeps,
} from "./context";
import { finishedTaskEntry, runningEntry, updateEntry } from "./entries";

/**
 * A session that ended its turn (`finished`) before its task is done has usually stopped to ask a
 * person something in a comment. That is a pause, not a failure: a reply resumes the same session.
 */
const WAITING_ON_YOU_PREFIX = "Waiting on you:";
const PAUSED_REASON = `${WAITING_ON_YOU_PREFIX} the session ended its turn before the task was done`;
const WAITING_FOR_INPUT_REASON = `${WAITING_ON_YOU_PREFIX} waiting for approval or input in T3 Code`;

/**
 * Recovers a `failed` entry that is still the latest attempt for its task when the task was
 * finished after all, or when its session is working again (a paused session that older code
 * marked failed). A retried task keeps its failed attempt as history.
 */
async function recoverFailedEntry(
  deps: WorkQueueDispatchDeps,
  entry: WorkQueueEntry,
  entries: readonly WorkQueueEntry[],
): Promise<WorkQueueEntry> {
  if (!isRepresentativeWorkQueueEntry(entry, entries)) return entry;
  if (await queueStore(deps).findActiveEntryForTask(entry.taskId)) return entry;
  const task = await deps.t3.storage.getTask(entry.taskId);
  if (!task) return entry;
  if (FINISHED_TASKS.has(task.status)) return finishedTaskEntry(deps, entry);
  const run = await deps.t3.store.getAgentRunByTaskId(entry.taskId);
  if (ownsRun(entry, run) && isActiveAgentRunState(run.state) && run.state !== "queued")
    return updateEntry(deps, entry, "running");
  return entry;
}

async function settleMergedEntry(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry): Promise<WorkQueueEntry> {
  const umbrella = entry.umbrellaTaskId ? await deps.t3.storage.getTask(entry.umbrellaTaskId) : undefined;
  return !entry.umbrellaTaskId || umbrella?.status === "done" ? updateEntry(deps, entry, "done") : entry;
}

function isStalePauseReason(reason: string | null): boolean {
  if (!reason) return false;
  return reason.startsWith(WAITING_ON_YOU_PREFIX) || reason.startsWith(ALL_PROVIDERS_AT_LIMIT_PREFIX);
}

/** The reason a run waits on a person, if it does. */
function personWaitReason(run: AgentRun, task: Task | null): string | undefined {
  if (task?.needsHuman) return `${WAITING_ON_YOU_PREFIX} ${task.needsHuman}`;
  if (run.state === "waiting_for_approval") return WAITING_FOR_INPUT_REASON;
  return undefined;
}

/** A paused run shows why only once it has left its provider. */
async function reflectLimitedRun(deps: WorkQueueDispatchDeps, entry: WorkQueueEntry, run: AgentRun) {
  if (!run.providerHistory?.at(-1)?.leftAt) return entry;
  return updateEntry(deps, entry, "running", formatAllProvidersAtLimit(run.resumeAt));
}

/** Reflects the live run of a `running` entry in its state and waiting reason. */
async function reflectRunState(
  deps: WorkQueueDispatchDeps,
  entry: WorkQueueEntry,
  { run, task }: { run: AgentRun; task: Task | null },
): Promise<WorkQueueEntry> {
  if (["failed", "stopped"].includes(run.state)) {
    return updateEntry(deps, entry, "failed", "Run ended before the task was completed");
  }
  if (run.state === "limited") return reflectLimitedRun(deps, entry, run);
  const waiting = personWaitReason(run, task);
  if (waiting) return updateEntry(deps, entry, "running", waiting);
  if (run.state === "finished") return updateEntry(deps, entry, "running", PAUSED_REASON);
  return isStalePauseReason(entry.waitingReason) ? updateEntry(deps, entry, "running", null) : entry;
}

function isQueuedLaunch(run: AgentRun): boolean {
  return run.state === "queued" || run.threadId.startsWith("queued:");
}

function hasStartedRun(entry: WorkQueueEntry, run: AgentRun | undefined): run is AgentRun {
  return ownsRun(entry, run) && !run.threadId.startsWith(RESERVED_PREFIX) && !isFailedQueuedLaunch(run);
}

export async function reconcileEntry(
  deps: WorkQueueDispatchDeps,
  initial: WorkQueueEntry,
  entries: readonly WorkQueueEntry[],
): Promise<WorkQueueEntry> {
  const recovered = initial.state === "failed" ? await recoverFailedEntry(deps, initial, entries) : initial;
  if (TERMINAL_ENTRIES.has(recovered.state)) return recovered;
  const task = await deps.t3.storage.getTask(recovered.taskId);
  const run = await deps.t3.store.getAgentRunByTaskId(recovered.taskId);
  if (!hasStartedRun(recovered, run)) return recovered;
  if (isQueuedLaunch(run)) {
    return recovered.state === "waiting"
      ? updateEntry(deps, recovered, "ready", "T3 host offline or waiting to dispatch")
      : recovered;
  }
  const entry = await runningEntry(deps, recovered);
  if (entry.state === "merged") return settleMergedEntry(deps, entry);
  if (entry.state !== "running") return entry;
  if (task && FINISHED_TASKS.has(task.status)) return finishedTaskEntry(deps, entry);
  return reflectRunState(deps, entry, { run, task });
}
