import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { TaskHandoff } from "@bitig/core";
import { confirmTaskHandoff, getTaskHandoffs } from "../services/task-handoffs";
import { useRealtimeEvent } from "./useRealtime";

interface HandoffListHandles {
  readonly lifetime: RefObject<AbortController | null>;
  readonly setHandoffs: (change: (current: TaskHandoff[]) => TaskHandoff[]) => void;
  readonly setError: (message: string | null) => void;
}

function useHandoffConfirmation(taskId: string, { lifetime, setHandoffs, setError }: HandoffListHandles) {
  const [isConfirming, setIsConfirming] = useState(false);

  const confirm = async (handoff: TaskHandoff) => {
    const signal = lifetime.current?.signal;
    if (!signal || isConfirming) return;
    setIsConfirming(true);
    setError(null);
    try {
      const confirmed = await confirmTaskHandoff(taskId, handoff, signal);
      if (!signal.aborted)
        setHandoffs((current) => current.map((item) => (item.id === confirmed.id ? confirmed : item)));
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Could not confirm handoff");
    } finally {
      if (!signal.aborted) setIsConfirming(false);
    }
  };
  return { isConfirming, confirm };
}

export function useTaskHandoffs(taskId: string) {
  const [handoffs, setHandoffs] = useState<TaskHandoff[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const lifetime = useRef<AbortController | null>(null);
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      try {
        const result = await getTaskHandoffs(taskId, signal);
        if (!signal.aborted) {
          setHandoffs(result);
          setError(null);
        }
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load handoffs");
      } finally {
        if (!signal.aborted) setIsLoading(false);
      }
    },
    [taskId],
  );

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    getTaskHandoffs(taskId, controller.signal)
      .then((result) => {
        setHandoffs(result);
        setError(null);
        setIsLoading(false);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Could not load handoffs");
        setIsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [taskId]);
  useRealtimeEvent((event) => {
    const signal = lifetime.current?.signal;
    if (signal && (event.type === "sync" || (event.type === "task.updated" && event.task.id === taskId)))
      void refresh(signal);
  });

  const confirmation = useHandoffConfirmation(taskId, { lifetime, setHandoffs, setError });
  return { handoffs, error, isLoading, ...confirmation };
}
