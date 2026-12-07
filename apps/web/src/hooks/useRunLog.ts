import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { ProjectT3Thread, RunLogEntry, RunLogPage } from "@bitig/core";
import { fetchConversationRunLogPage, fetchRunLogPage, type RunLogPageRequest } from "../services/run-log";
import { useRealtimeEvent } from "./useRealtime";

const LOAD_FAILED_MESSAGE = "Could not load the run log";
/** Polling interval (ms) while a conversation is working and its run log drawer is open (#BIT-349). */
export const CONVERSATION_RUN_LOG_POLL_INTERVAL_MS = 4_000;

export interface RunLogState {
  /** Oldest first, one per T3 item position. */
  readonly entries: readonly RunLogEntry[];
  readonly loading: boolean;
  readonly error: string | null;
}

type RunLogPageFetcher = (options: RunLogPageRequest) => Promise<RunLogPage>;

/** One open run log. Nothing outlives it: aborting the controller stops every request in flight. */
interface LogSession {
  readonly controller: AbortController;
  /** Position to read after; `undefined` reads from the start of the transcript. */
  cursor: number | undefined;
  runId: string | null;
  /** Each refresh waits for the previous one, so pages are never fetched twice or out of order. */
  queue: Promise<void>;
}

interface LogSink {
  readonly reset: () => void;
  readonly append: (entries: readonly RunLogEntry[]) => void;
}

function mergeEntries(previous: readonly RunLogEntry[], incoming: readonly RunLogEntry[]): readonly RunLogEntry[] {
  if (incoming.length === 0) return previous;
  const byPosition = new Map(previous.map((entry) => [entry.position, entry]));
  for (const entry of incoming) byPosition.set(entry.position, entry);
  return [...byPosition.values()].sort((a, b) => a.position - b.position);
}

/** Reads every page after the session's cursor, appending each one to the sink. */
async function readToEnd(fetchPage: RunLogPageFetcher, session: LogSession, sink: LogSink): Promise<void> {
  let hasMore = true;
  while (hasMore) {
    const page: RunLogPage = await fetchPage({
      afterPosition: session.cursor,
      signal: session.controller.signal,
    });
    if (session.controller.signal.aborted) return;
    if (page.runId !== session.runId) {
      const hadPages = session.cursor !== undefined;
      session.runId = page.runId;
      if (hadPages) {
        // The task was relaunched: the new run's transcript is read again from the start.
        session.cursor = undefined;
        sink.reset();
        continue;
      }
    }
    // A page that does not move the cursor forward ends the read, so a misbehaving T3 cannot loop it.
    const advanced = page.nextPosition !== null && page.nextPosition !== session.cursor;
    session.cursor = page.nextPosition ?? session.cursor;
    sink.append(page.entries);
    hasMore = page.hasMore && advanced;
  }
}

function useRunLogStream(
  fetchPage: RunLogPageFetcher,
): RunLogState & { readonly refreshRef: RefObject<(() => void) | null> } {
  const [entries, setEntries] = useState<readonly RunLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const session: LogSession = {
      controller: new AbortController(),
      cursor: undefined,
      runId: null,
      queue: Promise.resolve(),
    };
    const sink: LogSink = {
      reset: () => {
        setEntries([]);
      },
      append: (incoming) => {
        setEntries((previous) => mergeEntries(previous, incoming));
      },
    };
    const refresh = (): void => {
      session.queue = session.queue
        .then(() => readToEnd(fetchPage, session, sink))
        .then(
          () => {
            if (session.controller.signal.aborted) return;
            setError(null);
          },
          (err: unknown) => {
            if (session.controller.signal.aborted) return;
            console.warn("failed to load the run log", err);
            setError(LOAD_FAILED_MESSAGE);
          },
        )
        .finally(() => {
          if (!session.controller.signal.aborted) setLoading(false);
        });
    };
    refreshRef.current = refresh;
    refresh();
    return () => {
      session.controller.abort();
      refreshRef.current = null;
    };
  }, [fetchPage]);

  return { entries, loading, error, refreshRef };
}

/**
 * A task's run transcript, loaded page by page while the caller is mounted (#BIT-286). It is never
 * stored: unmounting aborts the requests in flight and drops the entries. Each run-activity event
 * fetches what is new since the last page. Mount it only while the drawer is open, keyed by task ID.
 */
export function useRunLog(taskId: string): RunLogState {
  const fetchPage = useCallback<RunLogPageFetcher>((options) => fetchRunLogPage(taskId, options), [taskId]);
  const { entries, loading, error, refreshRef } = useRunLogStream(fetchPage);

  useRealtimeEvent((event) => {
    const isThisTask =
      (event.type === "agent_run.activity" && event.taskId === taskId) ||
      (event.type === "agent_run.updated" && event.run.taskId === taskId);
    if (isThisTask) refreshRef.current?.();
  });

  return { entries, loading, error };
}

export type ConversationRunLogTarget = Pick<
  ProjectT3Thread,
  "projectId" | "threadId" | "hostId" | "state" | "updatedAt"
>;

/**
 * A conversation thread's run transcript, loaded page by page while the caller is mounted (#BIT-349).
 * Polls for new activity while the conversation is working and refreshes when its state updates.
 * Mount it only while the drawer is open, keyed by conversation ID.
 */
export function useConversationRunLog(thread: ConversationRunLogTarget): RunLogState {
  const { projectId, threadId, hostId, state, updatedAt } = thread;
  const fetchPage = useCallback<RunLogPageFetcher>(
    (options) => fetchConversationRunLogPage(projectId, threadId, { hostId, ...options }),
    [projectId, threadId, hostId],
  );
  const { entries, loading, error, refreshRef } = useRunLogStream(fetchPage);
  const lastRevisionRef = useRef(`${state}\n${updatedAt}`);

  useEffect(() => {
    const nextRevision = `${state}\n${updatedAt}`;
    if (lastRevisionRef.current === nextRevision) return;
    lastRevisionRef.current = nextRevision;
    refreshRef.current?.();
  }, [state, updatedAt, refreshRef]);

  useEffect(() => {
    if (state !== "working") return;
    const timer = setInterval(() => {
      refreshRef.current?.();
    }, CONVERSATION_RUN_LOG_POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [state, refreshRef]);

  return { entries, loading, error };
}
