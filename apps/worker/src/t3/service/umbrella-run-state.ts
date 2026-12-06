import { type AgentRun, type AgentRunChild, type AgentRunState, isActiveAgentRunState } from "@bitig/core";
import { ensureParentChildRows } from "./child-batch";
import {
  handBackCompletedChildTask,
  handBackEndedChildRun,
  handBackNeedsHumanChildTask,
} from "./child-handback";
import {
  type AgentRunChildEndState,
  ENDED_CHILD_RUN_STATES,
  endedChildState,
  FINISHED_TASK_STATUSES,
} from "./child-state";
import { currentTime, type T3ServiceDeps } from "./deps";
import { syncParentWaitingSubagentState } from "./umbrella-parent";
import { transitionChildAndMaybeResumeUmbrella } from "./umbrella-resume";

interface EndedChild {
  readonly taskId: string;
  readonly state: AgentRunChildEndState;
}

/** How a child marked as running really is: still active, ended, or neither. */
async function inspectRunningChild(
  deps: T3ServiceDeps,
  row: AgentRunChild,
  now: number,
): Promise<{ readonly active: boolean; readonly ended?: EndedChild | undefined }> {
  const { childTaskId: taskId } = row;
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    await deps.store.claimAgentRunChild(row.parentTaskId, taskId, { state: "stopped", now });
    return { active: false, ended: { taskId, state: "stopped" } };
  }
  const run = await deps.store.getAgentRunByTaskId(taskId);
  const state = endedChildState(task, run);
  if (state) return { active: false, ended: { taskId, state } };
  return { active: task.status === "in_progress" && run !== undefined && isActiveAgentRunState(run.state) };
}

async function inspectRunningChildren(
  deps: T3ServiceDeps,
  rows: readonly AgentRunChild[],
  now: number,
): Promise<{ readonly active: boolean; readonly lastEnded: EndedChild | undefined }> {
  let active = false;
  let lastEnded: EndedChild | undefined;
  for (const row of rows) {
    const child = await inspectRunningChild(deps, row, now);
    active ||= child.active;
    lastEnded = child.ended ?? lastEnded;
  }
  return { active, lastEnded };
}

/** Hands the batch back through one of its children, whose task or run says how it ended. */
async function handBackChild(
  deps: T3ServiceDeps,
  parentTaskId: string,
  childTaskId: string,
  endState: AgentRunChildEndState | undefined,
): Promise<void> {
  const task = await deps.storage.getTask(childTaskId);
  const run = await deps.store.getAgentRunByTaskId(childTaskId);
  if (task && FINISHED_TASK_STATUSES.has(task.status)) {
    await handBackCompletedChildTask(deps, task.id);
  } else if (task?.needsHuman) {
    await handBackNeedsHumanChildTask(deps, task.id);
  } else if (run && ENDED_CHILD_RUN_STATES.has(run.state)) {
    await handBackEndedChildRun(deps, run);
  } else if (endState) {
    await transitionChildAndMaybeResumeUmbrella(deps, { parentTaskId, childTaskId, endState });
  }
}

/** Hands the batch back through the child that ended last, or the one the umbrella run waits for. */
async function handBackEndedBatch(
  deps: T3ServiceDeps,
  run: AgentRun,
  lastEnded: EndedChild | undefined,
): Promise<AgentRunState | undefined> {
  const childTaskId = lastEnded?.taskId ?? run.waitingForTaskId;
  if (!childTaskId) return undefined;
  try {
    await handBackChild(deps, run.taskId, childTaskId, lastEnded?.state);
  } catch (error) {
    console.error("handing child task batch back to its umbrella T3 session failed", {
      taskId: run.taskId,
      childTaskId,
      error,
    });
  }
  return (await deps.store.getAgentRunByTaskId(run.taskId))?.state;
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
  const now = currentTime(deps);
  const latestRun = (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
  const runningRows = (await ensureParentChildRows(deps, latestRun, now)).filter((row) => row.state === "running");
  if (runningRows.length === 0 && !latestRun.waitingForTaskId) return liveState;

  const { active, lastEnded } = await inspectRunningChildren(deps, runningRows, now);
  if (active) {
    await syncParentWaitingSubagentState(deps, run.taskId, now);
    return "waiting_subagent";
  }
  return (await handBackEndedBatch(deps, run, lastEnded)) ?? liveState;
}
