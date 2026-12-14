import type { AgentRun, AgentRunState } from "@bitig/core";
import { dispatchWorkQueuesForT3 } from "../../work-queue/dispatcher";
import { syncWorkStallsAfterRunChange } from "../../work-stall/sync";
import { ignoreMissingT3Table } from "../provider-availability";
import { recordRunSummary } from "../run-milestones";
import { advanceHandoff } from "../../role-transitions";
import { handBackEndedChildRun } from "./child-handback";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import { ENDED_CHILD_RUN_STATES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { currentTime, publishRun, publishRunChild, type T3ServiceDeps } from "./deps";
import { continueStoppedRun } from "./failover";
import { flagFailedUmbrella } from "./umbrella-failed";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

const RESUMABLE_CHILD_ROW_STATES = new Set(["needs_human", "failed", "stopped"]);

/** Marks ended child rows running again and puts each umbrella back on `waiting_subagent` (#BIT-422). */
async function restoreEndedChildRows(deps: T3ServiceDeps, run: AgentRun, now: number): Promise<void> {
  const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(run.taskId), []);
  for (const row of parentRows) {
    if (!RESUMABLE_CHILD_ROW_STATES.has(row.state)) continue;
    const restored = await deps.store.updateAgentRunChild(row.parentTaskId, run.taskId, {
      state: "running",
      finishedAt: null,
      now,
    });
    await publishRunChild(deps, restored);
    await syncParentWaitingSubagentState(deps, row.parentTaskId, now);
  }
}

/** Lets umbrella tasks wait on a child again after its session resumed from needs_human, failed or stopped. */
async function reconcileResumedChild(deps: T3ServiceDeps, run: AgentRun): Promise<void> {
  try {
    const now = currentTime(deps);
    await restoreEndedChildRows(deps, run, now);
    const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(run.taskId), []);
    if (!parentRows.some((row) => row.state === "needs_human" || row.state === "running")) return;
    await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, run.taskId, {
      actor: T3_BITIG_COMMENT_AUTHOR,
      now,
    });
  } catch (error) {
    console.error("reconciling umbrella after resumed child run failed", {
      taskId: run.taskId,
      error,
    });
  }
}

async function advanceFinishedHandoff(deps: T3ServiceDeps, run: AgentRun): Promise<void> {
  try {
    await advanceHandoff(deps, run);
  } catch (error) {
    console.error("advancing a finished run's handoff failed", { taskId: run.taskId, error });
  }
}

async function handBackIfEnded(deps: T3ServiceDeps, run: AgentRun, stopReason: string | undefined): Promise<void> {
  if (!ENDED_CHILD_RUN_STATES.has(run.state)) return;
  try {
    await handBackEndedChildRun(deps, run, stopReason);
  } catch (error) {
    console.error("handing an ended child T3 session back to its umbrella task failed", {
      taskId: run.taskId,
      state: run.state,
      error,
    });
  }
}

interface RunStateChangeOptions {
  readonly stopReason?: string | undefined;
  readonly forceWorkQueueDispatch?: boolean | undefined;
}

/**
 * Runs after a run's stored state changed. A run that just stopped on a usage limit or a temporary
 * provider error continues on another provider (#BIT-297) or pauses in `limited` (#BIT-299) and
 * skips umbrella failed hand-back (#BIT-300). Otherwise, when a child session just failed or
 * stopped, its umbrella session is told (#BIT-141). A failed handback is logged, never thrown, so
 * reading live status or stopping a thread does not fail because of the umbrella task. Resolves to
 * the run as stored afterwards. Stalled work is detected last, once those steps had their say (#BIT-456).
 */
export async function afterRunStateChange(
  deps: T3ServiceDeps,
  previous: AgentRun,
  updated: AgentRun,
  options: RunStateChangeOptions = {},
): Promise<AgentRun> {
  const run = await followRunStateChange(deps, previous, updated, options);
  if (updated.state !== previous.state) await syncWorkStallsAfterRunChange(deps);
  return run;
}

async function followRunStateChange(
  deps: T3ServiceDeps,
  previous: AgentRun,
  updated: AgentRun,
  options: RunStateChangeOptions,
): Promise<AgentRun> {
  if (updated.pauseRequested) return updated;
  if (updated.state === previous.state) {
    if (options.forceWorkQueueDispatch) await dispatchWorkQueuesForT3(deps);
    return updated;
  }

  const continued = await continueStoppedRun(deps, updated, options.stopReason);
  if (continued) {
    await dispatchWorkQueuesForT3(deps);
    return continued;
  }
  await recordRunSummary(deps, updated);
  if (updated.state === "working") await reconcileResumedChild(deps, updated);
  await dispatchWorkQueuesForT3(deps);
  if (updated.state === "finished") await advanceFinishedHandoff(deps, updated);
  await handBackIfEnded(deps, updated, options.stopReason);
  await flagFailedUmbrella(deps, updated);
  return updated;
}

/** Stores and publishes a run state, without the follow-ups of `afterRunStateChange`. */
export async function markRunState(
  deps: T3ServiceDeps,
  run: AgentRun,
  state: AgentRunState,
  now: number,
): Promise<AgentRun> {
  if (run.state === state) return run;
  const updatedRun = (await deps.store.updateAgentRunState(run.taskId, { state, now })) ?? run;
  if (updatedRun.state !== run.state) await publishRun(deps, updatedRun);
  return updatedRun;
}

/** Stores a changed run state, publishes it and runs the follow-ups of the change. */
export async function storeRunState(
  deps: T3ServiceDeps,
  run: AgentRun,
  state: AgentRunState,
  now: number,
): Promise<void> {
  if (state === run.state) return;
  const updatedRun = await deps.store.updateAgentRunState(run.taskId, { state, now });
  if (!updatedRun) return;
  await publishRun(deps, updatedRun);
  await afterRunStateChange(deps, run, updatedRun);
}
