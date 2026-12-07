import {
  ValidationError,
  isSameT3ModelSelection,
  type AgentRun,
  type AgentRunProviderVisit,
  type AgentRunState,
  type T3ContinueModelOption,
  type T3ModelSelection,
} from "@bitig/core";
import { CONTINUATION_LEASE_MS } from "./constants";
import { currentTime, isPlaced, iso, latestCheckpointAt, type FailoverDeps, type PlacedRun } from "./deps";
import { executeLeasedContinuation } from "./execute";
import { listRunContinueOptions } from "./picking";
import { baseline, historyOf, withLease, withoutLease } from "./visits";

/** Raised when a manual failover/continue action cannot acquire a host slot or the run changed concurrently. */
export class FailoverConflictError extends Error {
  override readonly name = "FailoverConflictError";
  readonly code = "failover_conflict";
}

const CONTINUABLE_STATES: ReadonlySet<AgentRunState> = new Set(["limited", "failed", "stopped"]);

function refuse(path: string, message: string, input: unknown): never {
  throw new ValidationError("continueRun", [{ code: "custom", path: [path], message, input }]);
}

function assertContinuable(run: AgentRun): asserts run is PlacedRun {
  if (!CONTINUABLE_STATES.has(run.state)) {
    refuse(
      "state",
      `Cannot continue a run in state "${run.state}". Continue is available only for paused, failed, or stopped runs.`,
      run.state,
    );
  }
  if (!isPlaced(run)) {
    refuse("hostId", "This run has no recorded host or model and cannot be continued.", run.taskId);
  }
}

async function continuableProjectId(deps: FailoverDeps, taskId: string): Promise<string> {
  const task = await deps.storage.getTask(taskId);
  if (task?.status !== "in_progress") {
    refuse("taskId", "Only in-progress tasks can be continued.", taskId);
  }
  if (task.needsHuman) {
    refuse("needsHuman", "Resolve the open human request on this task before continuing.", taskId);
  }
  return task.projectId;
}

/** The option matching the selection; without requested effort, the model alone is enough. */
function matchOption(
  options: readonly T3ContinueModelOption[],
  selection: T3ModelSelection,
): T3ContinueModelOption | undefined {
  const exact = options.find((option) =>
    isSameT3ModelSelection(
      {
        providerInstanceId: option.providerInstanceId,
        model: option.model,
        ...(option.options ? { options: option.options } : {}),
      },
      selection,
    ),
  );
  if (exact || selection.options?.length) return exact;
  return options.find(
    (option) => option.providerInstanceId === selection.providerInstanceId && option.model === selection.model,
  );
}

/** The run's history with the current visit closed, followed by one on the chosen model. */
async function historyContinuingOn(
  deps: FailoverDeps,
  run: PlacedRun,
  { matched, now }: { matched: T3ContinueModelOption; now: number },
): Promise<AgentRunProviderVisit[]> {
  const history = historyOf(run).map(withoutLease);
  const last = history.at(-1);
  if (last && !last.leftAt) {
    history[history.length - 1] = { ...last, leftAt: iso(now) };
  }
  const checkpointAt = await latestCheckpointAt(deps, run.taskId);
  const options = matched.options?.map((option) => ({ ...option })) ?? [];
  return [
    ...history,
    {
      providerInstanceId: matched.providerInstanceId,
      model: matched.model,
      ...(options.length > 0 ? { options } : {}),
      levelKey: matched.levelKey,
      startedAt: iso(now),
      ...baseline(run.headSha, checkpointAt),
    },
  ];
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
  assertContinuable(run);
  const now = currentTime(deps);
  const projectId = await continuableProjectId(deps, run.taskId);
  const options = await listRunContinueOptions(deps.store, run, projectId, now);
  const matched = matchOption(options, selection);
  if (!matched) {
    refuse("selection", "Selected model must be a confirmed model at the run's level or above.", selection);
  }

  const providerHistory = await historyContinuingOn(deps, run, { matched, now });
  const switching = matched.providerInstanceId !== run.providerInstanceId || matched.model !== run.model;
  const leased = await deps.store.claimAgentRunFailover(
    run,
    {
      state: "limited",
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      ...(switching ? { failoverAttempt: (run.failoverAttempt ?? 0) + 1 } : {}),
      providerHistory: withLease(providerHistory),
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
