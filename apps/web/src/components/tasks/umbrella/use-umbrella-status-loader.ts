import { useCallback, useEffect, useRef, useState } from "react";
import type { UmbrellaChildrenStatusResponse } from "@bitig/core";
import { useRealtimeEvent } from "../../../hooks/useRealtime";
import { fetchUmbrellaChildren, T3ApiError } from "../../../services/t3";
import { applyChildRealtimePatch, classifyUmbrellaRealtimeEvent } from "./umbrella-children-model";

export function useUmbrellaStatusLoader(taskId: string, shouldLoad: boolean, strictErrors: boolean) {
  const [status, setStatus] = useState<UmbrellaChildrenStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingBatch, setConfirmingBatch] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(
    (options: { readonly quiet?: boolean | undefined } = {}): Promise<void> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      return fetchUmbrellaChildren(taskId, controller.signal).then(
        (next) => {
          if (controller.signal.aborted || !Array.isArray(next.children)) return;
          setStatus(next);
          setError(null);
          if (next.readyBatch.length === 0) setConfirmingBatch(false);
        },
        (err: unknown) => {
          if (controller.signal.aborted || options.quiet) return;
          if (err instanceof T3ApiError && strictErrors) setError(err.message);
        },
      );
    },
    [strictErrors, taskId],
  );

  useEffect(() => {
    if (!shouldLoad) return;
    void load();
    return () => {
      controllerRef.current?.abort();
    };
  }, [load, shouldLoad]);

  useRealtimeEvent((event) => {
    if (!shouldLoad) return;
    const action = classifyUmbrellaRealtimeEvent(event, taskId, status);
    if (action.patch) {
      const childPatch = action.patch;
      setStatus((prev) => applyChildRealtimePatch(prev, childPatch));
    }
    if (action.reload) void load({ quiet: true });
  });

  return { status, error, setError, confirmingBatch, setConfirmingBatch, load };
}
