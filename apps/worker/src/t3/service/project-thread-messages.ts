import {
  deriveLiveAgentRunState,
  deriveProjectT3ShortTitle,
  NotFoundError,
  PROJECT_T3_MESSAGE_MAX_CHARS,
  PROJECT_T3_MESSAGES_PAGE_LIMIT,
  type ProjectT3ThreadMessagesResponse,
} from "@bitig/core";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { resolveOriginatingProjectThreadHostId } from "./originating-host";
import { captureProjectDraft } from "./project-draft";
import { captureDistillResult } from "./project-thread-distill";
import { requireThreadProject } from "./project-thread-scope";

export interface ReadProjectT3ThreadMessagesOptions {
  readonly hostId?: string | undefined;
  readonly afterPosition?: number | undefined;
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
  await requireThreadProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, options.hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }

  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingProjectThreadHostId(deps, projectId, existing);
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now,
  });

  const readout = await mcpClient.readThreadMessages(existing.threadId, {
    afterPosition: options.afterPosition,
    limit: PROJECT_T3_MESSAGES_PAGE_LIMIT,
    maxCharsPerItem: PROJECT_T3_MESSAGE_MAX_CHARS,
  });

  let thread = existing;
  if (readout.thread || readout.recentRuns.length > 0) {
    const nextState = deriveLiveAgentRunState({
      thread: readout.thread,
      recentRuns: readout.recentRuns,
    });
    if (nextState !== existing.state) {
      thread =
        (await deps.store.updateProjectThreadState(projectId, existing.threadId, {
          hostId: targetHostId,
          state: nextState,
          now,
        })) ?? existing;
    }
  }

  if (
    (thread.titleSource ?? "auto") === "auto" &&
    thread.state !== "working" &&
    thread.state !== "queued"
  ) {
    const firstAssistant = readout.messages.find(
      (message) => message.role === "assistant" && message.text.trim().length > 0,
    );
    if (firstAssistant) {
      const nextTitle = deriveProjectT3ShortTitle({
        promptOrTitle: thread.title,
        assistantReply: firstAssistant.text,
      });
      if (nextTitle !== thread.title) {
        thread =
          (await deps.store.updateProjectThread(projectId, existing.threadId, {
            hostId: targetHostId,
            title: nextTitle,
          })) ?? thread;
      }
    }
  }

  thread =
    projectId === null
      ? await captureProjectDraft(deps, thread, readout.messages)
      : await captureDistillResult(deps, projectId, thread, readout.messages, targetHostId);

  const threadWithReason =
    readout.stopReason && (thread.state === "failed" || thread.state === "stopped")
      ? { ...thread, stopReason: readout.stopReason }
      : thread;

  return {
    thread: threadWithReason,
    messages: readout.messages,
    nextPosition: readout.nextPosition,
    hasMore: readout.hasMore,
    ...(readout.stopReason ? { stopReason: readout.stopReason } : {}),
  };
}
