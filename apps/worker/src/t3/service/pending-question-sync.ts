import {
  type AgentRunState,
  formatT3PendingQuestionsNeedsHuman,
  T3_PERMISSION_REQUIRED_MESSAGE,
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
  /** `undefined` when T3 could not read them; an empty list means the thread waits on a permission. */
  pendingQuestions?: readonly T3PendingQuestion[] | undefined;
  existingTask?: Task | undefined;
  now: number;
}

interface PendingRequestSyncResult {
  task?: Task | undefined;
  changed: boolean;
}

async function askPerson(deps: T3ServiceDeps, task: Task, question: string): Promise<Task> {
  const updatedTask = await (deps.automaticStorage ?? deps.storage).updateTask(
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
  const updatedTask = await (deps.automaticStorage ?? deps.storage).updateTask(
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

/**
 * What the thread asks a person for. `undefined` when T3 could not be read, or when a permission
 * request would replace a note Bitig did not write (#BIT-394).
 */
function requestForPerson(questions: readonly T3PendingQuestion[] | undefined, task: Task): string | undefined {
  if (!questions) return undefined;
  const question = formatT3PendingQuestionsNeedsHuman(questions);
  if (question) return question;
  const hasOwnNote = task.needsHuman !== undefined && task.updatedBy !== T3_BITIG_COMMENT_AUTHOR;
  return hasOwnNote ? undefined : T3_PERMISSION_REQUIRED_MESSAGE;
}

/** Whether T3 resumed on its own after a question that Bitig itself put on the task. */
function wasAnsweredInT3({ previousState, nextState }: PendingRequestSync, task: Task): boolean {
  return (
    previousState === "waiting_for_approval" &&
    nextState !== "waiting_for_approval" &&
    nextState !== "offline" &&
    task.needsHuman !== undefined &&
    task.updatedBy === T3_BITIG_COMMENT_AUTHOR
  );
}

/**
 * Syncs interactive T3 pending questions into `task.needsHuman` so Bitig surfaces them on the
 * board, in Needs you, in realtime/notifications, in work queues, and in umbrella batches without
 * anyone opening the task (#BIT-255). Unreadable permissions direct the person to T3. Only
 * auto-clears a resolved request when Bitig itself authored the task's waiting message.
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
    const question = requestForPerson(input.pendingQuestions, task);
    if (!question || task.needsHuman === question) return { task, changed: false };
    return { task: await askPerson(deps, task, question), changed: true };
  }
  if (wasAnsweredInT3(input, task)) {
    return { task: await clearAnsweredQuestion(deps, task, input.now), changed: true };
  }
  return { task, changed: false };
}
