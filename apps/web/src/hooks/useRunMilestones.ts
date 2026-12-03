import { useCallback, useEffect, useState } from "react";
import type { RunMilestone } from "@bitig/core";
import { fetchRunMilestones } from "../services/run-milestones";
import { useRealtimeEvent } from "./useRealtime";

function upsert(list: readonly RunMilestone[], next: RunMilestone): RunMilestone[] {
  const current = list.find((milestone) => milestone.id === next.id);
  if (!current) return [...list, next];
  if (Date.parse(next.updatedAt) < Date.parse(current.updatedAt)) return [...list];
  return list.map((milestone) => (milestone.id === next.id ? next : milestone));
}

function merge(list: readonly RunMilestone[], loaded: readonly RunMilestone[]): RunMilestone[] {
  return loaded.reduce(upsert, [...list]);
}

/**
 * One task's run milestones, kept live. Pass `enabled: false` for a task without a run.
 * Mount it once per task (key the component by task ID): state is not reset when `taskId` changes.
 */
export function useRunMilestones(taskId: string, enabled: boolean) {
  const [milestones, setMilestones] = useState<readonly RunMilestone[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) => {
      fetchRunMilestones(taskId, signal)
        .then((loaded) => {
          setMilestones((previous) => merge(previous, loaded));
          setError(null);
        })
        .catch((err: unknown) => {
          if (signal?.aborted) return;
          console.warn("failed to load run milestones", err);
          setError("Could not load the run timeline");
        });
    },
    [taskId],
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [enabled, load]);

  useRealtimeEvent((event) => {
    if (event.type === "run_milestone.saved" && event.milestone.taskId === taskId) {
      setMilestones((previous) => upsert(previous, event.milestone));
    } else if (event.type === "sync" && enabled) {
      load();
    }
  });

  return { milestones, error };
}
