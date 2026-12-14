import type { AgentRun, T3PendingQuestion, Task } from "@bitig/core";
import type { T3PendingQuestionsReadout } from "../client/live-status";
import type { T3ServiceDeps } from "./deps";
import { syncPendingRequestNeedsHuman } from "./pending-question-sync";
import { afterRunStateChange } from "./run-state";
import { flagUmbrellaMissingGit } from "./umbrella-missing-git";

/** The questions a thread waits on, or `undefined` when T3 could not read them. */
export function readableQuestions(
  readout: Pick<T3PendingQuestionsReadout, "pendingQuestions" | "pendingRequestUnreadable">,
): readonly T3PendingQuestion[] | undefined {
  return readout.pendingRequestUnreadable ? undefined : readout.pendingQuestions;
}

/** Syncs pending questions into the task and runs the follow-ups of a state change, after a live read. */
export async function finishRunSync(
  deps: T3ServiceDeps,
  previous: AgentRun,
  updated: AgentRun,
  live: {
    readonly pendingQuestions: readonly T3PendingQuestion[] | undefined;
    readonly stopReason?: string | undefined;
    readonly existingTask?: Task | undefined;
    readonly now: number;
  },
): Promise<{ readonly run: AgentRun; readonly task: Task | undefined; readonly needsHumanChanged: boolean }> {
  const { pendingQuestions, stopReason, existingTask, now } = live;
  const { task, changed } = await syncPendingRequestNeedsHuman(deps, {
    taskId: previous.taskId,
    previousState: previous.state,
    nextState: updated.state,
    pendingQuestions,
    existingTask,
    now,
  });
  const checkedTask = await flagUmbrellaMissingGit(deps, updated, task);
  const needsHumanChanged = changed || checkedTask !== task;
  const run = await afterRunStateChange(deps, previous, updated, {
    stopReason,
    forceWorkQueueDispatch: needsHumanChanged,
  });
  return { run, task: checkedTask, needsHumanChanged };
}
