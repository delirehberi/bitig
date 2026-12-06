import {
  defaultIdGenerator,
  NotFoundError,
  type ProjectT3Thread,
  type T3ThreadMessage,
  toTimestamp,
} from "@bitig/core";
import { buildDistillFollowUp, extractDistillResult } from "../distill";
import { currentTime, type T3ServiceDeps } from "./deps";
import { sendProjectT3Message } from "./project-thread-message";
import { requireProject } from "./project-thread-scope";
import { updateProjectT3Thread } from "./project-thread-update";

export interface DistillProjectT3ThreadOptions {
  hostId?: string | undefined;
  /** Archive the conversation once its distillation reply arrives (#BIT-276). */
  archive?: boolean | undefined;
}

/**
 * Sends the fixed Distill follow-up to a project thread (#BIT-276). The reply is captured later by
 * `captureDistillResult` when messages are read, so a Distill-and-archive waits for that reply.
 * A thread that already awaits a distillation is returned unchanged.
 */
export async function distillProjectT3Thread(
  deps: T3ServiceDeps,
  projectId: string,
  threadId: string,
  options: DistillProjectT3ThreadOptions = {},
): Promise<ProjectT3Thread> {
  await requireProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, options.hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }
  if (existing.distillRequestedAt !== undefined) {
    return existing;
  }

  const now = currentTime(deps);
  const requestedAt = toTimestamp(new Date(now));
  const armed = { hostId: existing.hostId, distillRequestedAt: now, distillArchiveRequested: options.archive === true };
  await deps.store.updateProjectThread(projectId, existing.threadId, armed);
  try {
    return await sendProjectT3Message(deps, projectId, threadId, {
      body: buildDistillFollowUp({ conversationId: existing.id, requestedAt }),
      hostId: options.hostId,
    });
  } catch (err) {
    await deps.store.updateProjectThread(projectId, existing.threadId, {
      hostId: existing.hostId,
      distillRequestedAt: null,
      distillArchiveRequested: false,
    });
    throw err;
  }
}

/**
 * Saves the distillation once the agent's reply for the pending request is among `messages`: the
 * summary on the thread, the decisions as a project note for new planning conversations, and the
 * archive if one was requested (#BIT-276).
 */
export async function captureDistillResult(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  messages: readonly T3ThreadMessage[],
  { projectId, hostId }: { readonly projectId: string; readonly hostId: string | undefined },
): Promise<ProjectT3Thread> {
  if (thread.distillRequestedAt === undefined) {
    return thread;
  }
  const result = extractDistillResult(messages, thread.distillRequestedAt);
  if (!result) {
    return thread;
  }

  const now = currentTime(deps);
  if (result.decisions.length > 0) {
    await deps.store.saveDecisionNote({
      id: defaultIdGenerator(),
      projectId,
      sourceThreadId: thread.id,
      body: result.decisions.map((decision) => `- ${decision}`).join("\n"),
      createdAt: now,
    });
  }
  const captured =
    (await deps.store.updateProjectThread(projectId, thread.threadId, {
      hostId: thread.hostId ?? hostId,
      distillSummary: result.summary,
      distilledAt: now,
      distillRequestedAt: null,
      distillArchiveRequested: false,
      updatedAt: now,
    })) ?? thread;
  if (thread.distillArchiveRequested !== true) {
    return captured;
  }
  return updateProjectT3Thread(deps, { projectId, threadId: thread.threadId, hostId }, { archived: true });
}
