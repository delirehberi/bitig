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

export function useRunActivity(runId: string | undefined) {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>();
  const [clock, setClock] = useState(Date.now);
  const lifecycle = useRef<{ runId: string; updatedAt: string } | undefined>(undefined);
  useEffect(() => {
    if (!runId) return;
    const timer = setInterval(() => { setClock(Date.now()); }, CLOCK_INTERVAL_MS);
    return () => { clearInterval(timer); };
  }, [runId]);

  useRealtimeEvent((event) => {
    if (!runId) return;
    if (event.type === "agent_run.activity" && event.runId === runId) {
      setSnapshot((previous) => {
        if (previous?.runId === runId && previous.activity === null && event.activity) return previous;
        if (previous?.runId === runId && previous.activity && event.activity &&
          Date.parse(event.activity.lastEventAt) < Date.parse(previous.activity.lastEventAt)) return previous;
        return { runId, activity: event.activity, receivedAt: Date.now() };
      });
    } else if (event.type === "agent_run.updated" && event.run.id === runId) {
      if (lifecycle.current?.runId === runId && Date.parse(event.run.updatedAt) <= Date.parse(lifecycle.current.updatedAt)) return;
      lifecycle.current = { runId, updatedAt: event.run.updatedAt };
      if (!isActiveAgentRunState(event.run.state)) {
        setSnapshot({ runId, activity: null, receivedAt: Date.now() });
      } else if (snapshot?.activity === null) {
        setSnapshot(undefined);
      }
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
