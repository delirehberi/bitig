import {
  type AgentRunState,
  formatT3PendingQuestionsNeedsHuman,
  type T3PendingQuestion,
  type Task,
} from "@bitig/core";
import { recordRunMilestones } from "../run-milestones";
import { handBackNeedsHumanChildTask } from "./child-handback";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";

interface PendingRequestSync {
  taskId: string;
  previousState: AgentRunState;
  nextState: AgentRunState;
  pendingQuestions?: readonly T3PendingQuestion[] | undefined;
  existingTask?: Task | undefined;
  now: number;
}

interface PendingRequestSyncResult {
  task?: Task | undefined;
  changed: boolean;
}

async function askPerson(deps: T3ServiceDeps, task: Task, question: string): Promise<Task> {
  const updatedTask = await deps.storage.updateTask(
    task.id,
    { needsHuman: question },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  try {
    await handBackNeedsHumanChildTask(deps, updatedTask.id);
  } catch (error) {
    console.error("handing a child task with a T3 pending question back to its umbrella failed", {
      taskId: updatedTask.id,
      error,
    });
  }
  await recordRunMilestones(deps, updatedTask.id, [{ kind: "question", question }]);
  return updatedTask;
}

async function clearAnsweredQuestion(deps: T3ServiceDeps, task: Task, now: number): Promise<Task> {
  const updatedTask = await deps.storage.updateTask(
    task.id,
    { needsHuman: null },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  try {
    await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, updatedTask.id, {
      actor: T3_BITIG_COMMENT_AUTHOR,
      now,
    });
  } catch (error) {
    console.error("reconciling umbrella after external pending request answer failed", {
      taskId: updatedTask.id,
      error,
    });
  }
  return updatedTask;
}

/** Whether T3 resumed on its own after a question that Bitig itself put on the task. */
function wasAnsweredInT3({ previousState, nextState }: PendingRequestSync, task: Task): boolean {
  return (
    previousState === "waiting_for_approval" &&
    nextState === "working" &&
    task.needsHuman !== undefined &&
    task.updatedBy === T3_BITIG_COMMENT_AUTHOR
  );
}

/**
 * Syncs interactive T3 pending questions into `task.needsHuman` so Bitig surfaces them on the
 * board, in Needs you, in realtime/notifications, in work queues, and in umbrella batches without
 * anyone opening the task (#BIT-255). Only sets `needsHuman` when T3 returns interactive questions
 * (leaving non-question approval prompts untouched), and only auto-clears `needsHuman` on an
 * external T3 resume (`waiting_for_approval` -> `working`) when Bitig itself authored it.
 */
export async function syncPendingRequestNeedsHuman(
  deps: T3ServiceDeps,
  input: PendingRequestSync,
): Promise<PendingRequestSyncResult> {
  const task = input.existingTask ?? (await deps.storage.getTask(input.taskId));
  if (!task || FINISHED_TASK_STATUSES.has(task.status)) {
    return { task: task ?? undefined, changed: false };
  }

  if (input.nextState === "waiting_for_approval") {
    const question = formatT3PendingQuestionsNeedsHuman(input.pendingQuestions ?? []);
    if (!question || task.needsHuman === question) return { task, changed: false };
    return { task: await askPerson(deps, task, question), changed: true };
  }
  if (wasAnsweredInT3(input, task)) {
    return { task: await clearAnsweredQuestion(deps, task, input.now), changed: true };
  }
  return { task, changed: false };
}
