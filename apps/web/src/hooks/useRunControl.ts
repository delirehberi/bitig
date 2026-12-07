import { useEffect, useRef, useState } from "react";
import type { AgentRun, RunControlInput } from "@bitig/core";
import { sendRunControl } from "../services/run-controls";

type ControlAction =
  | { action: "steer"; text: string }
  | { action: "pause" | "resume" | "stop" }
  | { action: "approve" | "reject"; approvalId: string };

export function useRunControl(taskId: string, run: AgentRun | undefined) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; input: RunControlInput } | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [taskId, run?.id],
  );

  async function control(action: ControlAction): Promise<void> {
    if (!run || controller.current) return;
    const key = JSON.stringify({ ...action, runId: run.id });
    const input: RunControlInput =
      retry.current?.key === key ? retry.current.input : { ...action, runId: run.id, requestId: crypto.randomUUID() };
    retry.current = { key, input };
    const abort = new AbortController();
    controller.current = abort;
    setPending(true);
    setError(null);
    try {
      await sendRunControl(taskId, input, abort.signal);
      retry.current = null;
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not control this run");
      throw failure;
    } finally {
      controller.current = null;
      setPending(false);
    }
  }
  return { control, pending, error };
}
