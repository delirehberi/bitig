import {
  deriveLiveAgentRunState,
  deriveProjectT3ShortTitle,
  PROJECT_T3_MESSAGE_MAX_CHARS,
  PROJECT_T3_MESSAGES_PAGE_LIMIT,
  type ProjectT3Thread,
  type ProjectT3ThreadMessagesResponse,
  type T3ThreadMessage,
} from "@bitig/core";
import { currentTime, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { captureProjectDraft } from "./project-draft";
import { captureDistillResult } from "./project-thread-distill";
import type { T3ThreadMessagesReadout } from "../client/messages";
import { omitFalsy } from "../records";
import { connectT3Host } from "./connection";
import { requireProjectThread } from "./project-thread-scope";
import type { T3PendingQuestionsReadout } from "../client/live-status";

export interface ReadProjectT3ThreadMessagesOptions {
  readonly hostId?: string | undefined;
  readonly afterPosition?: number | undefined;
}

async function syncThreadState(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  readout: T3ThreadMessagesReadout & T3PendingQuestionsReadout,
  now: number,
): Promise<ProjectT3Thread> {
  if (!readout.thread && readout.recentRuns.length === 0) return thread;
  const state = deriveLiveAgentRunState({
    thread: readout.thread,
    recentRuns: readout.recentRuns,
    pendingRequestIds: readout.pendingRequestIds,
  });
  if (state === thread.state) return thread;
  const { projectId = null, threadId, hostId } = thread;
  return (await deps.store.updateProjectThreadState(projectId, threadId, { hostId, state, now })) ?? thread;
}

/** Shortens an automatic title once the agent's first reply is complete. */
async function syncAutoTitle(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  messages: readonly T3ThreadMessage[],
): Promise<ProjectT3Thread> {
  const isAutoTitle = (thread.titleSource ?? "auto") === "auto";
  if (!isAutoTitle || thread.state === "working" || thread.state === "queued") return thread;
  const firstReply = messages.find((message) => message.role === "assistant" && message.text.trim().length > 0);
  if (!firstReply) return thread;
  const title = deriveProjectT3ShortTitle({ promptOrTitle: thread.title, assistantReply: firstReply.text });
  if (title === thread.title) return thread;
  const { projectId = null, threadId, hostId } = thread;
  return (await deps.store.updateProjectThread(projectId, threadId, { hostId, title })) ?? thread;
}

/**
 * Reads user and assistant messages from a project-level T3 thread (#BIT-131), paged forward with
 * `afterPosition` (exclusive). Only threads Bitig recorded for this project can be read, and the
 * readout always targets the thread's originating `hostId` (#BIT-147).
 */
export async function readProjectT3ThreadMessages(
  deps: T3ServiceDeps,
  projectId: string | null,
  threadId: string,
  options: ReadProjectT3ThreadMessagesOptions = {},
): Promise<ProjectT3ThreadMessagesResponse> {
  const existing = await requireProjectThread(deps, projectId, threadId, options.hostId);

  const now = currentTime(deps);
  const targetHostId = requireRecordedHostId(existing.hostId);
  const mcpClient = await connectT3Host(deps, targetHostId, now);

  const messagesReadout = await mcpClient.readThreadMessages(existing.threadId, {
    afterPosition: options.afterPosition,
    limit: PROJECT_T3_MESSAGES_PAGE_LIMIT,
    maxCharsPerItem: PROJECT_T3_MESSAGE_MAX_CHARS,
  });
  const pending = await mcpClient.readThreadPendingQuestions(existing.threadId);
  const readout = { ...messagesReadout, ...pending };

  const { messages, stopReason, nextPosition, hasMore } = readout;
  const synced = await syncAutoTitle(deps, await syncThreadState(deps, existing, readout, now), messages);
  const thread =
    projectId === null
      ? await captureProjectDraft(deps, synced, messages)
      : await captureDistillResult(deps, synced, messages, { projectId, hostId: targetHostId, client: mcpClient });
  const isStopped = thread.state === "failed" || thread.state === "stopped";
  return {
    thread: isStopped ? { ...thread, ...omitFalsy({ stopReason }) } : thread,
    messages,
    nextPosition,
    hasMore,
    pendingRequestId: pending.pendingRequestId,
    pendingQuestions: pending.pendingQuestions,
    ...omitFalsy({ stopReason, pendingRequestUnreadable: pending.pendingRequestUnreadable }),
  };
}
