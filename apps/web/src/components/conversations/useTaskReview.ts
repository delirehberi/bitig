import { useState } from "react";
import { taskCode, type Project, type Task, type UpdateTaskInput } from "@bitig/core";
import type { ReviewActions, ReviewProgress } from "../task-review/types";
import { confirmWorkQueue } from "../../services/work-queue";
import { errorMessage } from "./conversation-model";

/** The app's task list and writes, as the conversation screen needs them. */
export interface ConversationTaskSource {
  readonly tasks: readonly Task[];
  readonly updateTask: (id: string, patch: UpdateTaskInput) => Promise<Task>;
  /** Re-reads tasks without a loading state, to pick up the agent's new drafts. */
  readonly resyncTasks: () => Promise<void>;
}

const NOT_QUEUED_MESSAGE = "This task was not queued. Check its dependencies and the project's T3 mapping.";

/** Queues the tasks, approving them; returns why any of them stayed out of the queue. */
async function queueTasks(selected: readonly { id: string; code: string }[]): Promise<Map<string, string>> {
  const codes = selected.map((item) => item.code);
  const result = await confirmWorkQueue({
    prompt: `Queue ${codes.join(" ")}`,
    items: codes,
    approvals: codes,
    overrides: [],
  });
  const queued = new Set(result.queue.entries.map((entry) => entry.taskId));
  return new Map(selected.filter((item) => !queued.has(item.id)).map((item) => [item.id, NOT_QUEUED_MESSAGE]));
}

function useReviewProgress() {
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());

  /** Runs one request for some tasks; resolves to false when any of them failed. */
  async function run(ids: readonly string[], fallback: string, work: () => Promise<Map<string, string> | undefined>) {
    setBusyIds((previous) => new Set([...previous, ...ids]));
    setErrors((previous) => new Map([...previous].filter(([id]) => !ids.includes(id))));
    let failures: Map<string, string>;
    try {
      failures = (await work()) ?? new Map<string, string>();
    } catch (err: unknown) {
      const message = errorMessage(err, fallback);
      failures = new Map(ids.map((id) => [id, message]));
    }
    setErrors((previous) => new Map([...previous, ...failures]));
    setBusyIds((previous) => new Set([...previous].filter((id) => !ids.includes(id))));
    return failures.size === 0;
  }

  const progress: ReviewProgress = { busyIds, errors };
  return { progress, run };
}

/** Review actions on drafted tasks, with per-task busy and error state (#BIT-275). */
export function useTaskReview(
  source: ConversationTaskSource,
  projects: readonly Project[],
): { readonly actions: ReviewActions; readonly progress: ReviewProgress } {
  const { progress, run } = useReviewProgress();

  function withCodes(ids: readonly string[]) {
    return source.tasks.flatMap((task) => {
      const code = ids.includes(task.id)
        ? taskCode(
            task,
            projects.find((p) => p.id === task.projectId),
          )
        : undefined;
      return code ? [{ id: task.id, code }] : [];
    });
  }

  const actions: ReviewActions = {
    onSave: (id, edit) =>
      run([id], "Could not save the task.", async () => {
        await source.updateTask(id, { title: edit.title, description: edit.description });
        return undefined;
      }),
    onApprove: (ids) => {
      for (const id of ids) {
        void run([id], "Could not approve the task.", async () => {
          await source.updateTask(id, { pendingApproval: null, status: "todo" });
          return undefined;
        });
      }
    },
    onApproveAndQueue: (ids) => {
      void run(ids, "Could not queue the task.", async () => {
        const failures = await queueTasks(withCodes(ids));
        await source.resyncTasks();
        return failures;
      });
    },
    onReject: (id) => {
      void run([id], "Could not reject the task.", async () => {
        await source.updateTask(id, { status: "archived" });
        return undefined;
      });
    },
  };

  return { actions, progress };
}
