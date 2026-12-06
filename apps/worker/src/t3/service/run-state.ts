import { type AgentRun, type AgentRunState, isActiveAgentRunState } from "@bitig/core";
import { dispatchWorkQueuesForT3 } from "../../work-queue/dispatcher";
import { recordRunSummary } from "../run-milestones";
import { ignoreMissingT3Table } from "../provider-availability";
import { ensureParentChildRows } from "./child-batch";
import {
  handBackCompletedChildTask,
  handBackEndedChildRun,
  handBackNeedsHumanChildTask,
  transitionChildAndMaybeResumeUmbrella,
} from "./child-handback";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import {
  type AgentRunChildEndState,
  childPausedMidTask,
  ENDED_CHILD_RUN_STATES,
  FINISHED_TASK_STATUSES,
} from "./child-state";
import { publishRun, type T3ServiceDeps } from "./deps";
import { continueStoppedRun } from "./failover";
import { syncParentWaitingSubagentState } from "./umbrella-parent";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";

/**
 * Runs after a run's stored state changed. A run that just stopped on a usage limit or a temporary
 * provider error continues on another provider (#BIT-297) or pauses in `limited` (#BIT-299) and
 * skips umbrella failed hand-back (#BIT-300). Otherwise, when a child session just failed or
 * stopped, its umbrella session is told (#BIT-141). A failed handback is logged, never thrown, so
 * reading live status or stopping a thread does not fail because of the umbrella task. Resolves to
 * the run as stored afterwards.
 */
export async function afterRunStateChange(
  deps: T3ServiceDeps,
  previous: AgentRun,
  updated: AgentRun,
  stopReason?: string,
  options?: { forceWorkQueueDispatch?: boolean | undefined },
): Promise<AgentRun> {
  if (updated.pauseRequested) return updated;
  const stateChanged = updated.state !== previous.state;
  if (stateChanged) {
    const continued = await continueStoppedRun(deps, updated, stopReason);
    if (continued) {
      await dispatchWorkQueuesForT3(deps);
      return continued;
    }
  }
  if (!stateChanged && !options?.forceWorkQueueDispatch) return updated;
  if (stateChanged) await recordRunSummary(deps, updated);
  if (stateChanged && updated.state === "working") {
    try {
      const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(updated.taskId), []);
      if (parentRows.some((row) => row.state === "needs_human")) {
        await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, updated.taskId, {
          actor: T3_BITIG_COMMENT_AUTHOR,
          now: deps.now ? deps.now() : Date.now(),
        });
      }
    } catch (error) {
      console.error("reconciling umbrella after resumed child run failed", {
        taskId: updated.taskId,
        error,
      });
    }
  }
  await dispatchWorkQueuesForT3(deps);
  if (!stateChanged || !ENDED_CHILD_RUN_STATES.has(updated.state)) return updated;
  try {
    await handBackEndedChildRun(deps, updated, stopReason);
  } catch (error) {
    console.error("handing an ended child T3 session back to its umbrella task failed", {
      taskId: updated.taskId,
      state: updated.state,
      error,
    });
  }
  return updated;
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

/**
 * The state to store for a run whose thread T3 reports as `liveState` (#BIT-141, #BIT-189). An
 * umbrella session that waits on child tasks is idle on T3 (`finished`), but stays
 * `waiting_subagent` while any child in the batch is in progress with an active session. When all
 * children in the batch have finished, set `needsHuman`, or failed/stopped, the umbrella session is
 * handed the batch's context instead: this also retries a handback that failed earlier because T3
 * could not be reached.
 */
export async function resolveUmbrellaRunState(
  deps: T3ServiceDeps,
  run: AgentRun,
  liveState: AgentRunState,
): Promise<AgentRunState> {
  if (run.pauseRequested || liveState !== "finished") return liveState;
  const now = deps.now ? deps.now() : Date.now();
  const latestRun = (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
  const children = await ensureParentChildRows(deps, latestRun, now);
  const runningRows = children.filter((c) => c.state === "running");
  if (runningRows.length === 0 && !latestRun.waitingForTaskId) {
    return liveState;
  }

  let anyStillActive = false;
  let lastEndedChildId: string | undefined;
  let lastEndedChildState: AgentRunChildEndState | undefined;

  for (const row of runningRows) {
    const child = await deps.storage.getTask(row.childTaskId);
    if (!child) {
      await deps.store.claimAgentRunChild(run.taskId, row.childTaskId, { state: "stopped", now });
      lastEndedChildId = row.childTaskId;
      lastEndedChildState = "stopped";
      continue;
    }
    const childRun = await deps.store.getAgentRunByTaskId(child.id);
    const childFinished = FINISHED_TASK_STATUSES.has(child.status);
    const childNeedsHuman = Boolean(child.needsHuman) || childPausedMidTask(child, childRun);
    const childRunEnded = Boolean(childRun && ENDED_CHILD_RUN_STATES.has(childRun.state));

    if (!childFinished && !childNeedsHuman && !childRunEnded) {
      if (child.status === "in_progress" && childRun && isActiveAgentRunState(childRun.state)) {
        anyStillActive = true;
      }
      continue;
    }

    lastEndedChildId = child.id;
    lastEndedChildState = childFinished
      ? "done"
      : childNeedsHuman
        ? "needs_human"
        : childRun?.state === "failed"
          ? "failed"
          : "stopped";
  }

  if (anyStillActive) {
    await syncParentWaitingSubagentState(deps, run.taskId, now);
    return "waiting_subagent";
  }

  const triggerChildId = lastEndedChildId ?? run.waitingForTaskId;
  if (!triggerChildId) {
    return liveState;
  }

  try {
    const triggerTask = await deps.storage.getTask(triggerChildId);
    const triggerRun = await deps.store.getAgentRunByTaskId(triggerChildId);
    if (triggerTask && FINISHED_TASK_STATUSES.has(triggerTask.status)) {
      await handBackCompletedChildTask(deps, triggerTask.id);
    } else if (triggerTask?.needsHuman) {
      await handBackNeedsHumanChildTask(deps, triggerTask.id);
    } else if (triggerRun && ENDED_CHILD_RUN_STATES.has(triggerRun.state)) {
      await handBackEndedChildRun(deps, triggerRun);
    } else if (lastEndedChildState) {
      await transitionChildAndMaybeResumeUmbrella(deps, {
        parentTaskId: run.taskId,
        childTaskId: triggerChildId,
        endState: lastEndedChildState,
      });
    }
  } catch (error) {
    console.error("handing child task batch back to its umbrella T3 session failed", {
      taskId: run.taskId,
      childTaskId: triggerChildId,
      error,
    });
  }
  return (await deps.store.getAgentRunByTaskId(run.taskId))?.state ?? liveState;
}
