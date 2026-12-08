import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { ProjectT3Thread, ProjectT3ThreadMessagesResponse, T3ThreadMessage, T3PendingQuestion } from "@bitig/core";
import { fetchProjectT3ThreadMessages } from "../../services/t3";
import { errorMessage } from "./conversation-model";

/** Polling interval (ms) while a conversation is working (#BIT-131). */
export const CONVERSATION_POLL_INTERVAL_MS = 4_000;
/** Max forward pages read in a single load to prevent unbounded loops (#BIT-131). */
const MAX_CONVERSATION_PAGES = 5;

function mergeThreadMessages(
  existing: readonly T3ThreadMessage[],
  incoming: readonly T3ThreadMessage[],
): T3ThreadMessage[] {
  if (incoming.length === 0) return [...existing];
  const byPosition = new Map<number, T3ThreadMessage>();
  for (const msg of existing) byPosition.set(msg.position, msg);
  for (const msg of incoming) byPosition.set(msg.position, msg);
  return [...byPosition.values()].sort((a, b) => a.position - b.position);
}

interface ThreadTarget {
  readonly projectId: string | undefined;
  readonly threadId: string;
  readonly hostId: string | undefined;
}

interface LoadedMessageBatch {
  readonly pending?: ProjectT3ThreadMessagesResponse | undefined;
  readonly collected: readonly T3ThreadMessage[];
  readonly cursor: number | undefined;
  readonly latestThread: ProjectT3Thread | undefined;
  readonly aborted: boolean;
}

function reconcileLoadedThread(res: ProjectT3ThreadMessagesResponse): ProjectT3Thread {
  const stopReason = res.stopReason ?? res.thread.stopReason;
  return stopReason ? { ...res.thread, stopReason } : res.thread;
}

function resolveNextCursor(
  res: ProjectT3ThreadMessagesResponse,
  current: number | undefined,
): { readonly cursor: number | undefined; readonly advanced: boolean } {
  const nextCursor = res.nextPosition ?? res.messages.at(-1)?.position ?? current;
  return {
    cursor: nextCursor ?? undefined,
    advanced: nextCursor !== undefined && nextCursor !== current,
  };
}

async function fetchMessagePages(
  target: ThreadTarget,
  startCursor: number | undefined,
  signal: AbortSignal | undefined,
): Promise<LoadedMessageBatch> {
  let cursor = startCursor;
  let latestThread: ProjectT3Thread | undefined;
  let pending: ProjectT3ThreadMessagesResponse | undefined;
  const collected: T3ThreadMessage[] = [];

  for (let page = 0; page < MAX_CONVERSATION_PAGES; page++) {
    const res = await fetchProjectT3ThreadMessages(target.projectId, target.threadId, {
      ...(target.hostId ? { hostId: target.hostId } : {}),
      afterPosition: cursor,
      signal,
    });
    if (signal?.aborted) return { collected, cursor, latestThread, aborted: true };
    latestThread = reconcileLoadedThread(res);
    pending = res;
    collected.push(...res.messages);

    const step = resolveNextCursor(res, cursor);
    cursor = step.cursor;
    if (!res.hasMore || !step.advanced) break;
  }

  return { collected, cursor, latestThread, pending, aborted: Boolean(signal?.aborted) };
}

function applyLoadedBatch(options: {
  readonly batch: LoadedMessageBatch;
  readonly initial: boolean;
  readonly lastPositionRef: RefObject<number | undefined>;
  readonly hasLoadedInitialRef: RefObject<boolean>;
  readonly onUpdated: (updated: ProjectT3Thread) => void;
  readonly setMessages: React.Dispatch<React.SetStateAction<T3ThreadMessage[]>>;
}): void {
  const { batch, initial } = options;
  if (batch.cursor !== undefined) options.lastPositionRef.current = batch.cursor;
  if (batch.collected.length > 0 || initial) {
    options.setMessages((prev) => mergeThreadMessages(initial ? [] : prev, batch.collected));
  }
  options.hasLoadedInitialRef.current = true;
  if (batch.latestThread) options.onUpdated(batch.latestThread);
}

function usePollingEffect(isWorking: boolean, onTick: (signal: AbortSignal) => void): void {
  useEffect(() => {
    if (!isWorking) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      onTick(controller.signal);
    }, CONVERSATION_POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [isWorking, onTick]);
}

/** What a waiting thread asks for. */
export interface ConversationRequest {
  readonly id: string | undefined;
  readonly questions: readonly T3PendingQuestion[];
  /** The request was not read yet, or T3 could not read it. */
  readonly isUnknown: boolean;
}

/** Whether the thread waits on something that cannot be answered in Bitig. */
export function needsAnswerInT3(thread: ProjectT3Thread, request: ConversationRequest): boolean {
  return thread.state === "waiting_for_approval" && (!request.id || request.questions.length === 0);
}

function toConversationRequest(loaded: ProjectT3ThreadMessagesResponse | undefined): ConversationRequest {
  return {
    id: loaded?.pendingRequestId,
    questions: loaded?.pendingQuestions ?? [],
    isUnknown: !loaded || loaded.pendingRequestUnreadable === true,
  };
}

export interface ConversationMessagesState {
  readonly request: ConversationRequest;
  readonly messages: readonly T3ThreadMessage[];
  /** True only for the first load, before any message arrived. */
  readonly isLoading: boolean;
  readonly error: string | null;
  /** Fetches messages added since the last load, e.g. after a follow-up was sent. */
  readonly reload: () => void;
}

function useMessageLoader(thread: ProjectT3Thread, onThreadUpdated: (updated: ProjectT3Thread) => void) {
  const [pending, setPending] = useState<ProjectT3ThreadMessagesResponse>();
  const [messages, setMessages] = useState<T3ThreadMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastPositionRef = useRef<number | undefined>(undefined);
  const hasLoadedInitialRef = useRef(false);
  const onUpdatedRef = useRef(onThreadUpdated);
  useEffect(() => {
    onUpdatedRef.current = onThreadUpdated;
  }, [onThreadUpdated]);

  const { projectId, threadId, hostId } = thread;

  const load = useCallback(
    async (options: { readonly initial: boolean; readonly signal?: AbortSignal | undefined }) => {
      const isAborted = () => Boolean(options.signal?.aborted);
      setError(null);
      try {
        const startCursor = options.initial ? undefined : lastPositionRef.current;
        const batch = await fetchMessagePages({ projectId, threadId, hostId }, startCursor, options.signal);
        if (!batch.aborted) {
          setPending(batch.pending);
          applyLoadedBatch({
            batch,
            initial: options.initial,
            lastPositionRef,
            hasLoadedInitialRef,
            onUpdated: (updated) => {
              onUpdatedRef.current(updated);
            },
            setMessages,
          });
        }
      } catch (err: unknown) {
        if (!isAborted()) setError(errorMessage(err, "Could not load the conversation messages."));
      } finally {
        if (options.initial && !isAborted()) setIsLoading(false);
      }
    },
    [projectId, threadId, hostId],
  );

  return { messages, isLoading, error, hasLoadedInitialRef, load, request: toConversationRequest(pending) };
}

/**
 * Reads a conversation's messages forward from the last position, and polls while the agent works.
 * `onThreadUpdated` receives the reconciled thread state (including `stopReason`) from every read.
 * Callers key the component by thread so a switch starts from an empty message list.
 */
export function useConversationMessages(
  thread: ProjectT3Thread,
  onThreadUpdated: (updated: ProjectT3Thread) => void,
): ConversationMessagesState {
  const { messages, isLoading, error, hasLoadedInitialRef, load, request } = useMessageLoader(thread, onThreadUpdated);

  useEffect(() => {
    const controller = new AbortController();
    void load({ initial: !hasLoadedInitialRef.current, signal: controller.signal });
    return () => {
      controller.abort();
    };
  }, [load, hasLoadedInitialRef]);

  const poll = useCallback(
    (signal: AbortSignal) => {
      void load({ initial: false, signal });
    },
    [load],
  );
  usePollingEffect(thread.state === "working" || thread.state === "waiting_for_approval", poll);

  const reload = useCallback(() => {
    void load({ initial: false });
  }, [load]);

  return { messages, isLoading, error, reload, request };
}
