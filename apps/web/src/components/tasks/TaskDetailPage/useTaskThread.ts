import { useCallback, useMemo, useRef } from "react";
import type { Comment, StorageProvider, Task } from "@bitig/core";
import { useCheckpoints } from "../../../hooks/useCheckpoints";
import { useComments } from "../../../hooks/useComments";
import { useRunMilestones } from "../../../hooks/useRunMilestones";
import { agentNameForT3 } from "../t3-run-state";
import { latestActivityAt, runLastActivityAt } from "../task-run-liveness";
import { buildTimelineItems } from "../timeline/items";
import type { TaskRunContext } from "./useTaskRunContext";

function findLastAgentAuthor(comments: readonly Comment[]): string | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (c?.authorType === "agent" && c.author) return c.author;
  }
  return undefined;
}

function useThreadComments(storage: StorageProvider, taskId: string) {
  const { comments, addComment, deleteComment } = useComments(storage, taskId);
  const threadRef = useRef<HTMLDivElement>(null);
  const addCommentAndFollow = useCallback(
    async (body: string) => {
      const added = await addComment(body);
      // The chat is newest-first, so the person's new message sits at the top of the thread.
      if (threadRef.current) threadRef.current.scrollTop = 0;
      return added;
    },
    [addComment],
  );
  const removeComment = (id: string) => {
    void deleteComment(id).catch(() => undefined);
  };
  return { comments, threadRef, addCommentAndFollow, removeComment };
}

export function useTaskThread(options: {
  readonly task: Task;
  readonly storage: StorageProvider;
  readonly run: TaskRunContext;
  readonly needsHumanClearedAt: string | null;
}) {
  const { task, storage, run, needsHumanClearedAt } = options;
  const { t3, threadUpdatedAt, now } = run;
  const thread = useThreadComments(storage, task.id);
  const { comments } = thread;
  const { checkpoints } = useCheckpoints(storage, task.id);
  const { milestones, error: milestonesError } = useRunMilestones(task.id, t3 !== undefined);

  const lastAgentAuthor = useMemo(() => findLastAgentAuthor(comments), [comments]);
  const agentName = agentNameForT3(t3, lastAgentAuthor);
  const chatLastActivityAt = runLastActivityAt({
    run: t3?.run,
    threadUpdatedAt,
    checkpointAt: latestActivityAt(checkpoints.map((checkpoint) => checkpoint.createdAt)),
    taskUpdatedAt: task.updatedAt,
  });

  const timelineItems = useMemo(
    () =>
      buildTimelineItems({
        task,
        comments,
        checkpoints,
        run: t3?.run ?? null,
        agentName,
        needsHumanClearedAt,
        milestones,
        now,
      }),
    [task, comments, checkpoints, t3?.run, agentName, needsHumanClearedAt, milestones, now],
  );

  return { ...thread, agentName, chatLastActivityAt, milestonesError, timelineItems };
}
