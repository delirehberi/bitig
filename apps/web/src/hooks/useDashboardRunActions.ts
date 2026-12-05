import type { StorageMode, Task } from "@bitig/core";
import { useMemo } from "react";
import { dispatchTaskT3Run, startTaskT3Run, stopTaskT3Run } from "../services/t3";
import { dispatchRealtimeEvent } from "./useRealtime";

export interface UseDashboardRunActionsOptions {
  readonly mode: StorageMode;
  /** Overrides the T3 launch from the dashboard; defaults to the Worker API in `cloudflare` mode. */
  readonly onStartT3Thread?: ((task: Task) => Promise<void>) | undefined;
  /** Overrides dispatching a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onDispatchQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  /** Overrides cancelling a queued run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onCancelQueuedRun?: ((taskId: string) => Promise<void>) | undefined;
  /** Overrides stopping a possibly stuck run from Agents working now; defaults to the Worker API in `cloudflare` mode. */
  readonly onStopRun?: ((taskId: string) => Promise<void>) | undefined;
}

export interface DashboardRunActions {
  readonly startT3Thread: ((task: Task) => Promise<void>) | undefined;
  readonly dispatchQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly cancelQueuedRun: ((taskId: string) => Promise<void>) | undefined;
  readonly stopRun: ((taskId: string) => Promise<void>) | undefined;
}

export async function startT3ThreadFromDashboard(task: Task): Promise<void> {
  // Default model and an isolated worktree; the task view offers the full launch options.
  const launched = await startTaskT3Run(task.id);
  // Feed the result through the same channel as server pushes so every view updates at once.
  dispatchRealtimeEvent({ type: "task.updated", task: launched.task });
  dispatchRealtimeEvent({ type: "agent_run.updated", run: launched.run });
}

export async function dispatchQueuedRunFromDashboard(taskId: string): Promise<void> {
  const updated = await dispatchTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

export async function cancelQueuedRunFromDashboard(taskId: string): Promise<void> {
  const updated = await stopTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

export async function stopRunFromDashboard(taskId: string): Promise<void> {
  const updated = await stopTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

/**
 * Resolves the dashboard's T3 run actions (#BIT-344), preferring caller-supplied overrides (tests)
 * and falling back to the Worker API in `cloudflare` mode.
 */
export function useDashboardRunActions({
  mode,
  onStartT3Thread,
  onDispatchQueuedRun,
  onCancelQueuedRun,
  onStopRun,
}: UseDashboardRunActionsOptions): DashboardRunActions {
  const t3Available = mode === "cloudflare";
  return useMemo(
    () => ({
      startT3Thread: onStartT3Thread ?? (t3Available ? startT3ThreadFromDashboard : undefined),
      dispatchQueuedRun: onDispatchQueuedRun ?? (t3Available ? dispatchQueuedRunFromDashboard : undefined),
      cancelQueuedRun: onCancelQueuedRun ?? (t3Available ? cancelQueuedRunFromDashboard : undefined),
      stopRun: onStopRun ?? (t3Available ? stopRunFromDashboard : undefined),
    }),
    [t3Available, onStartT3Thread, onDispatchQueuedRun, onCancelQueuedRun, onStopRun],
  );
}
