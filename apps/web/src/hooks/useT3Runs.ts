import {
  isActiveAgentRunState,
  type AgentRun,
  type AgentRunChild,
  type T3ProjectActiveSession,
  type T3RunsLiveHostError,
  type T3RunsLiveResponse,
} from "@bitig/core";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { T3ApiError, fetchT3Runs } from "../services/t3";
import { useRealtimeEvent } from "./useRealtime";

export interface UseT3RunsOptions {
  /** False skips every fetch, e.g. when a parent or a test already supplies the runs. */
  readonly enabled?: boolean;
  /**
   * Re-reads `/api/t3/runs` on this interval while the page is visible. The worker only
   * reconciles thread states with the T3 host when this endpoint is read, so a view that must
   * notice a thread starting to wait on a person polls it. Omit to load once.
   */
  readonly pollIntervalMs?: number;
}

export interface T3RunsState {
  readonly runs: readonly AgentRun[];
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly umbrellaChildren: readonly AgentRunChild[];
  /** Connected hosts that could not be read on the last load (#BIT-218). */
  readonly hostErrors: readonly T3RunsLiveHostError[];
  /** True until the first load settles. */
  readonly isLoading: boolean;
  /** True while a manual refresh is in flight. */
  readonly isRefreshing: boolean;
  /** The last load failure, cleared by the next successful load. */
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
}

const UNKNOWN_FAILURE = "Could not load T3 sessions";

function describeError(error: unknown): string {
  if (error instanceof T3ApiError) return error.message;
  console.error("unexpected T3 runs failure", error);
  return UNKNOWN_FAILURE;
}

function sessionKey(session: T3ProjectActiveSession): string {
  return `${session.hostId ?? ""}\n${session.threadId}`;
}

/**
 * Sessions from a host that failed this load stay on screen as the last known state, marked stale,
 * instead of vanishing for one poll (#BIT-218). Sessions of healthy hosts come from the response as-is.
 */
export function keepLastKnownSessions(
  previous: readonly T3ProjectActiveSession[],
  next: readonly T3ProjectActiveSession[],
  hostErrors: readonly T3RunsLiveHostError[],
): T3ProjectActiveSession[] {
  const previousByKey = new Map(previous.map((session) => [sessionKey(session), session]));
  const current = next.map((session) => {
    const lastKnown = previousByKey.get(sessionKey(session));
    return lastKnown?.updatedAt &&
      (!session.updatedAt || Date.parse(lastKnown.updatedAt) > Date.parse(session.updatedAt))
      ? { ...session, updatedAt: lastKnown.updatedAt }
      : session;
  });
  if (hostErrors.length === 0) return current;
  const failedHostIds = new Set(hostErrors.map((hostError) => hostError.hostId));
  const nextKeys = new Set(next.map(sessionKey));
  const kept = previous
    .filter(
      (session) =>
        session.hostId !== undefined && failedHostIds.has(session.hostId) && !nextKeys.has(sessionKey(session)),
    )
    .map((session) => ({ ...session, stale: true }));
  return [...current, ...kept];
}

function upsertRun(runs: readonly AgentRun[], run: AgentRun): AgentRun[] {
  // The worker keeps one run per task, so the task id identifies it.
  const index = runs.findIndex((existing) => existing.taskId === run.taskId);
  if (index === -1) return [...runs, run];
  const next = [...runs];
  next[index] = run;
  return next;
}

function upsertRunChild(children: readonly AgentRunChild[], child: AgentRunChild): AgentRunChild[] {
  const index = children.findIndex(
    (existing) => existing.parentTaskId === child.parentTaskId && existing.childTaskId === child.childTaskId,
  );
  if (index === -1) return [...children, child];
  const next = [...children];
  next[index] = child;
  return next;
}

interface T3RunsStore {
  readonly runs: readonly AgentRun[];
  readonly setRuns: Dispatch<SetStateAction<readonly AgentRun[]>>;
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly setActiveSessions: Dispatch<SetStateAction<readonly T3ProjectActiveSession[]>>;
  readonly umbrellaChildren: readonly AgentRunChild[];
  readonly setUmbrellaChildren: Dispatch<SetStateAction<readonly AgentRunChild[]>>;
  readonly hostErrors: readonly T3RunsLiveHostError[];
  readonly setHostErrors: Dispatch<SetStateAction<readonly T3RunsLiveHostError[]>>;
}

function useT3RunsStore(): T3RunsStore {
  const [runs, setRuns] = useState<readonly AgentRun[]>([]);
  const [activeSessions, setActiveSessions] = useState<readonly T3ProjectActiveSession[]>([]);
  const [umbrellaChildren, setUmbrellaChildren] = useState<readonly AgentRunChild[]>([]);
  const [hostErrors, setHostErrors] = useState<readonly T3RunsLiveHostError[]>([]);
  return {
    runs,
    setRuns,
    activeSessions,
    setActiveSessions,
    umbrellaChildren,
    setUmbrellaChildren,
    hostErrors,
    setHostErrors,
  };
}

function applyActivityTimestamp(
  sessions: readonly T3ProjectActiveSession[],
  run: AgentRun,
  timestamp: string,
): T3ProjectActiveSession[] {
  return sessions.map((session) =>
    session.threadId === run.threadId &&
    session.hostId === run.hostId &&
    (session.updatedAt === undefined || Date.parse(timestamp) > Date.parse(session.updatedAt))
      ? { ...session, updatedAt: timestamp, stale: false }
      : session,
  );
}

function useT3RunsPolling(enabled: boolean, pollIntervalMs: number | undefined, load: () => Promise<void>) {
  useEffect(() => {
    if (!enabled || pollIntervalMs === undefined || pollIntervalMs <= 0) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void load();
    }, pollIntervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [enabled, pollIntervalMs, load]);
}

function useT3RunsRealtime(enabled: boolean, store: T3RunsStore) {
  const { runs, setRuns, setActiveSessions, setUmbrellaChildren } = store;
  useRealtimeEvent((event) => {
    if (!enabled) return;
    if (event.type === "agent_run.updated") {
      setRuns((prev) => upsertRun(prev, event.run));
      if (!isActiveAgentRunState(event.run.state)) {
        setActiveSessions((prev) =>
          prev.filter((session) => session.threadId !== event.run.threadId && session.taskId !== event.run.taskId),
        );
      }
    } else if (event.type === "agent_run_child.updated") {
      setUmbrellaChildren((prev) => upsertRunChild(prev, event.child));
    } else if (event.type === "agent_run.activity" && event.activity) {
      const run = runs.find((candidate) => candidate.id === event.runId);
      if (!run) return;
      const timestamp = event.activity.lastEventAt;
      setActiveSessions((prev) => applyActivityTimestamp(prev, run, timestamp));
    }
  });
}

function useT3RunsLoader(enabled: boolean, store: ReturnType<typeof useT3RunsStore>) {
  const { setRuns, setActiveSessions, setUmbrellaChildren, setHostErrors } = store;
  const [isLoading, setIsLoading] = useState(enabled);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // State is only set in promise callbacks, never synchronously in the effects that call this.
  const load = useCallback((): Promise<void> => {
    // A newer load supersedes an older one, so stale responses never overwrite fresh state.
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    return fetchT3Runs(controller.signal).then(
      (response: T3RunsLiveResponse) => {
        if (controller.signal.aborted) return;
        const responseHostErrors = response.hostErrors ?? [];
        setRuns(response.runs);
        setActiveSessions((prev) => keepLastKnownSessions(prev, response.activeSessions ?? [], responseHostErrors));
        setUmbrellaChildren(response.umbrellaChildren ?? []);
        setHostErrors(responseHostErrors);
        setError(null);
        setIsLoading(false);
      },
      (loadError: unknown) => {
        if (controller.signal.aborted) return;
        setError(describeError(loadError));
        setIsLoading(false);
      },
    );
  }, [setRuns, setActiveSessions, setUmbrellaChildren, setHostErrors]);

  const refresh = useCallback(async (): Promise<void> => {
    setIsRefreshing(true);
    try {
      await load();
    } finally {
      setIsRefreshing(false);
    }
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    return () => {
      controllerRef.current?.abort();
    };
  }, [enabled, load]);

  return { isLoading, isRefreshing, error, load, refresh };
}

/**
 * Live T3 runs, active project sessions, and umbrella child rows from `/api/t3/runs`, kept current by
 * `agent_run.updated` and `agent_run_child.updated` realtime events and, optionally, by polling.
 */
export function useT3Runs({ enabled = true, pollIntervalMs }: UseT3RunsOptions = {}): T3RunsState {
  const store = useT3RunsStore();
  const { isLoading, isRefreshing, error, load, refresh } = useT3RunsLoader(enabled, store);

  useT3RunsPolling(enabled, pollIntervalMs, load);
  useT3RunsRealtime(enabled, store);

  return {
    runs: store.runs,
    activeSessions: store.activeSessions,
    umbrellaChildren: store.umbrellaChildren,
    hostErrors: store.hostErrors,
    isLoading,
    isRefreshing,
    error,
    refresh,
  };
}
