import {
  NotFoundError,
  formatMergedFeedbackCommentBody,
  type FeedbackEntry,
  type Task,
} from "@bitig/core";
import type { D1FeedbackStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import {
  actorOption,
  createScopedFeedbackStore,
  resolveFeedbackActor,
  reviewedByOption,
} from "./context";


export interface FeedbackTaskEntry {
  readonly store: D1FeedbackStore;
  readonly entry: FeedbackEntry;
}

/** Loads the task, throwing `NotFoundError("task", id)` when it does not exist. */
export async function requireTask(c: Context<AppEnv>, id: string): Promise<Task> {
  const task = await c.get("storage").getTask(id);
  if (!task) {
    throw new NotFoundError("task", id);
  }
  return task;
}

/** Loads the feedback entry linked to `feedbackTask`, throwing when there is none. */
export async function requireFeedbackEntry(
  c: Context<AppEnv>,
  feedbackTask: Task,
): Promise<FeedbackTaskEntry> {
  const store = createScopedFeedbackStore(c);
  const entry = await store.getEntryByTaskId(feedbackTask.id, {
    signal: c.req.raw.signal,
  });
  if (!entry) {
    throw new NotFoundError("feedback_entry", feedbackTask.id);
  }
  return { store, entry };
}

/** Sets the triage outcome, detaching the entry from its task. */
export function closeFeedbackEntry(
  c: Context<AppEnv>,
  target: FeedbackTaskEntry,
  outcome: "merged" | "rejected" | "spam",
  actor: string | undefined,
): Promise<FeedbackEntry> {
  return target.store.setEntryOutcome(target.entry.id, outcome, {
    ...reviewedByOption(actor),
    clearTaskId: true,
    signal: c.req.raw.signal,
  });
}

export async function deleteFeedbackTask(
  c: Context<AppEnv>,
  taskId: string,
  actor: string | undefined,
): Promise<void> {
  await c.get("storage").deleteTask(taskId, {
    signal: c.req.raw.signal,
    ...actorOption(actor),
  });
}

function addMergedFeedbackComment(
  c: Context<AppEnv>,
  feedbackTask: Task,
  targetTask: Task,
  actor: string | undefined,
) {
  const user = c.get("user");
  return c.get("storage").addComment(
    {
      taskId: targetTask.id,
      body: formatMergedFeedbackCommentBody(feedbackTask),
      authorType: "human",
      ...(actor !== undefined ? { author: actor } : {}),
      ...(user?.id !== undefined ? { authorId: user.id } : {}),
      ...(user?.avatarUrl !== undefined ? { authorAvatarUrl: user.avatarUrl } : {}),
    },
    {
      signal: c.req.raw.signal,
      ...actorOption(actor),
    },
  );
}

/** Merges the feedback task into `targetTaskId` as a comment, then deletes the feedback task. */
export async function mergeTaskFeedback(c: Context<AppEnv>, id: string, targetTaskId: string) {
  const storage = c.get("storage");
  const [feedbackTask, targetTask] = await Promise.all([
    storage.getTask(id),
    storage.getTask(targetTaskId),
  ]);
  if (!feedbackTask) {
    throw new NotFoundError("task", id);
  }
  if (!targetTask) {
    throw new NotFoundError("task", targetTaskId);
  }
  const target = await requireFeedbackEntry(c, feedbackTask);
  const actor = resolveFeedbackActor(c);
  const comment = await addMergedFeedbackComment(c, feedbackTask, targetTask, actor);
  const updatedEntry = await closeFeedbackEntry(c, target, "merged", actor);
  await deleteFeedbackTask(c, feedbackTask.id, actor);
  return c.json({
    ...updatedEntry,
    entry: updatedEntry,
    comment,
    targetTaskId: targetTask.id,
    mergedIntoTaskId: targetTask.id,
    deletedTaskId: feedbackTask.id,
  });
}

export async function rejectTaskFeedback(c: Context<AppEnv>, id: string) {
  const feedbackTask = await requireTask(c, id);
  const target = await requireFeedbackEntry(c, feedbackTask);
  const actor = resolveFeedbackActor(c);
  const updatedEntry = await closeFeedbackEntry(c, target, "rejected", actor);
  await deleteFeedbackTask(c, feedbackTask.id, actor);
  return c.json({
    ...updatedEntry,
    entry: updatedEntry,
    deletedTaskId: feedbackTask.id,
  });
}

export async function markTaskFeedbackSpam(c: Context<AppEnv>, id: string) {
  const feedbackTask = await requireTask(c, id);
  const target = await requireFeedbackEntry(c, feedbackTask);
  const actor = resolveFeedbackActor(c);
  const updatedEntry = await closeFeedbackEntry(c, target, "spam", actor);
  const { entry, store } = target;
  let blockedIp = false;
  if (entry.ipHash !== undefined) {
    await store.blockIpHash(entry.formId, entry.ipHash, {
      signal: c.req.raw.signal,
    });
    blockedIp = true;
  }
  await deleteFeedbackTask(c, feedbackTask.id, actor);
  return c.json({
    ...updatedEntry,
    entry: updatedEntry,
    deletedTaskId: feedbackTask.id,
    blockedIp,
  });
}
