import { useState } from "react";
import type { TaskFeedbackActionResult, TaskFeedbackClient } from "@bitig/api-client";
import type { Task } from "@bitig/core";
import { isFeedbackTask } from "../../../domain/feedback-tasks";
import { dispatchRealtimeEvent } from "../../../hooks/useRealtime";
import type { FeedbackTaskControls } from "../feedback-task-controls";

function withoutId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!ids.has(id)) return ids;
  const next = new Set(ids);
  next.delete(id);
  return next;
}

function toggleId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

async function runFeedbackRemovalBatch(args: {
  readonly targets: readonly Task[];
  readonly action: (task: Task) => Promise<TaskFeedbackActionResult>;
  readonly onRemoved: (deletedTaskId: string) => void;
  readonly onError: (message: string | null) => void;
}): Promise<void> {
  args.onError(null);
  for (const task of args.targets) {
    try {
      const result = await args.action(task);
      dispatchRealtimeEvent({ type: "task.deleted", id: result.deletedTaskId });
      args.onRemoved(result.deletedTaskId);
    } catch (err: unknown) {
      args.onError(err instanceof Error ? err.message : "The feedback action failed.");
      return;
    }
  }
}

function createFeedbackActionHandlers(args: {
  readonly feedbackApi: TaskFeedbackClient | undefined;
  readonly mergeSource: Task | null;
  readonly onRemoved: (id: string) => void;
  readonly onError: (msg: string | null) => void;
}) {
  const rejectFeedbackTasks = (targets: readonly Task[]) => {
    if (!args.feedbackApi) return;
    const api = args.feedbackApi;
    void runFeedbackRemovalBatch({
      targets,
      action: (t) => api.rejectTaskFeedback(t.id),
      onRemoved: args.onRemoved,
      onError: args.onError,
    });
  };
  const markFeedbackTasksAsSpam = (targets: readonly Task[]) => {
    if (!args.feedbackApi) return;
    const api = args.feedbackApi;
    void runFeedbackRemovalBatch({
      targets,
      action: (t) => api.markTaskFeedbackSpam(t.id),
      onRemoved: args.onRemoved,
      onError: args.onError,
    });
  };
  const mergeFeedback = async (target: Task) => {
    if (!args.feedbackApi || !args.mergeSource) {
      throw new Error("Merging feedback is unavailable right now.");
    }
    const result = await args.feedbackApi.mergeTaskFeedback(args.mergeSource.id, target.id);
    dispatchRealtimeEvent({ type: "task.deleted", id: result.deletedTaskId });
    dispatchRealtimeEvent({ type: "sync" });
    args.onRemoved(result.deletedTaskId);
  };
  return { rejectFeedbackTasks, markFeedbackTasksAsSpam, mergeFeedback };
}

export function useFeedbackReviewActions(
  feedbackApi: TaskFeedbackClient | undefined,
  awaitingApprovalOnly: boolean,
  filteredTasks: readonly Task[],
) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [mergeSource, setMergeSource] = useState<Task | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const onRemoved = (id: string) => {
    setSelectedIds((prev) => withoutId(prev, id));
  };
  const handlers = createFeedbackActionHandlers({
    feedbackApi,
    mergeSource,
    onRemoved,
    onError: setFeedbackError,
  });

  const feedbackControls: FeedbackTaskControls | null =
    feedbackApi && awaitingApprovalOnly
      ? {
          selectedIds,
          onMerge: setMergeSource,
          onReject: (t) => {
            handlers.rejectFeedbackTasks([t]);
          },
          onSpam: (t) => {
            handlers.markFeedbackTasksAsSpam([t]);
          },
          onToggleSelect: (t) => {
            setSelectedIds((prev) => toggleId(prev, t.id));
          },
        }
      : null;

  const selectedFeedback = feedbackControls
    ? filteredTasks.filter((t) => selectedIds.has(t.id) && t.pendingApproval === true && isFeedbackTask(t))
    : [];

  return {
    mergeSource,
    setMergeSource,
    feedbackError,
    feedbackControls,
    selectedFeedback,
    ...handlers,
    clearFeedbackSelection: () => {
      setSelectedIds(new Set());
    },
  };
}
