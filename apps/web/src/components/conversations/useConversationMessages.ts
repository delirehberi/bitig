import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectT3Thread, T3ThreadMessage } from "@bitig/core";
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
  for (const msg of existing) {
    byPosition.set(msg.position, msg);
  }
  for (const msg of incoming) {
    byPosition.set(msg.position, msg);
  }
  return [...byPosition.values()].sort((a, b) => a.position - b.position);
}

export interface ConversationMessagesState {
  readonly messages: readonly T3ThreadMessage[];
  /** True only for the first load, before any message arrived. */
  readonly isLoading: boolean;
  readonly error: string | null;
  /** Fetches messages added since the last load, e.g. after a follow-up was sent. */
  readonly reload: () => void;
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
  const [messages, setMessages] = useState<T3ThreadMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastPositionRef = useRef<number | undefined>(undefined);
  const hasLoadedInitialRef = useRef(false);
  const onUpdatedRef = useRef(onThreadUpdated);
  useEffect(() => {
    onUpdatedRef.current = onThreadUpdated;
  }, [onThreadUpdated]);

  const projectId = thread.projectId;
  const threadId = thread.threadId;
  const hostId = thread.hostId;

  const load = useCallback(
    async (options: { readonly initial: boolean; readonly signal?: AbortSignal | undefined }) => {
      setError(null);
      try {
        let cursor = options.initial ? undefined : lastPositionRef.current;
        let latestThread: ProjectT3Thread | undefined;
        const collected: T3ThreadMessage[] = [];

        for (let page = 0; page < MAX_CONVERSATION_PAGES; page++) {
          const res = await fetchProjectT3ThreadMessages(projectId, threadId, {
            ...(hostId ? { hostId } : {}),
            afterPosition: cursor,
            signal: options.signal,
          });
          if (options.signal?.aborted) return;
          const stopReason = res.stopReason ?? res.thread.stopReason;
          latestThread = stopReason ? { ...res.thread, stopReason } : res.thread;
          collected.push(...res.messages);

          const nextCursor = res.nextPosition ?? res.messages.at(-1)?.position ?? cursor;
          const advanced = nextCursor !== undefined && nextCursor !== cursor;
          cursor = nextCursor ?? undefined;

          if (!res.hasMore || !advanced) break;
        }

        if (options.signal?.aborted) return;
        if (cursor !== undefined) {
          lastPositionRef.current = cursor;
        }
        if (collected.length > 0 || options.initial) {
          setMessages((prev) => (options.initial ? mergeThreadMessages([], collected) : mergeThreadMessages(prev, collected)));
        }
        hasLoadedInitialRef.current = true;
        if (latestThread) {
          onUpdatedRef.current(latestThread);
        }
      } catch (err: unknown) {
        if (options.signal?.aborted) return;
        setError(errorMessage(err, "Could not load the conversation messages."));
      } finally {
        if (options.initial && !options.signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [projectId, threadId, hostId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load({ initial: !hasLoadedInitialRef.current, signal: controller.signal });
    return () => {
      controller.abort();
    };
  }, [load]);

  const isWorking = thread.state === "working";
  useEffect(() => {
    if (!isWorking) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void load({ initial: false, signal: controller.signal });
    }, CONVERSATION_POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [isWorking, load]);

  const reload = useCallback(() => {
    void load({ initial: false });
  }, [load]);

  return { messages, isLoading, error, reload };
}
