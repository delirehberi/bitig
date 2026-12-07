import { useEffect, useRef, useState } from "react";
import { isActiveAgentRunState, type RunActivity } from "@bitig/core";
import { useRealtimeEvent } from "./useRealtime";

const CLOCK_INTERVAL_MS = 1_000;
export const RUN_ACTIVITY_STALE_AFTER_MS = 30_000;

interface ActivitySnapshot {
  readonly runId: string;
  readonly activity: RunActivity | null;
  readonly receivedAt: number;
}

interface LifecycleCursor {
  readonly runId: string;
  readonly updatedAt: string;
}

function isStaleActivityEvent(previous: ActivitySnapshot, next: RunActivity): boolean {
  if (previous.activity === null) return true;
  return Date.parse(next.lastEventAt) < Date.parse(previous.activity.lastEventAt);
}

function nextActivitySnapshot(
  previous: ActivitySnapshot | undefined,
  runId: string,
  activity: RunActivity | null,
): ActivitySnapshot {
  if (previous?.runId === runId && activity !== null && isStaleActivityEvent(previous, activity)) {
    return previous;
  }
  return { runId, activity, receivedAt: Date.now() };
}

function isStaleLifecycleUpdate(cursor: LifecycleCursor | undefined, runId: string, updatedAt: string): boolean {
  return cursor?.runId === runId && Date.parse(updatedAt) <= Date.parse(cursor.updatedAt);
}

export function useRunActivity(runId: string | undefined) {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>();
  const [clock, setClock] = useState(Date.now);
  const lifecycle = useRef<LifecycleCursor | undefined>(undefined);
  useEffect(() => {
    if (!runId) return;
    const timer = setInterval(() => {
      setClock(Date.now());
    }, CLOCK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [runId]);

  useRealtimeEvent((event) => {
    if (!runId) return;
    if (event.type === "agent_run.activity" && event.runId === runId) {
      setSnapshot((previous) => nextActivitySnapshot(previous, runId, event.activity));
      return;
    }
    if (event.type !== "agent_run.updated" || event.run.id !== runId) return;
    if (isStaleLifecycleUpdate(lifecycle.current, runId, event.run.updatedAt)) return;
    lifecycle.current = { runId, updatedAt: event.run.updatedAt };
    if (!isActiveAgentRunState(event.run.state)) {
      setSnapshot({ runId, activity: null, receivedAt: Date.now() });
    } else if (snapshot?.activity === null) {
      setSnapshot(undefined);
    }
  });

  const current = snapshot?.runId === runId ? snapshot : undefined;
  const fresh = current && clock - current.receivedAt < RUN_ACTIVITY_STALE_AFTER_MS;
  return {
    activity: fresh ? current.activity : undefined,
    ended: current?.activity === null,
    now: new Date(clock),
  };
}
