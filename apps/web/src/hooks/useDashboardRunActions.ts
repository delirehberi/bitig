import type { StorageMode, Task } from "@bitig/core";
import { useMemo } from "react";
import { sendRunControl } from "../services/run-controls";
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
  readonly restartRun: ((taskId: string, runId: string) => Promise<void>) | undefined;
}

async function startT3ThreadFromDashboard(task: Task): Promise<void> {
  // Default model and an isolated worktree; the task view offers the full launch options.
  const launched = await startTaskT3Run(task.id);
  // Feed the result through the same channel as server pushes so every view updates at once.
  dispatchRealtimeEvent({ type: "task.updated", task: launched.task });
  dispatchRealtimeEvent({ type: "agent_run.updated", run: launched.run });
}

async function dispatchQueuedRunFromDashboard(taskId: string): Promise<void> {
  const updated = await dispatchTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

async function cancelQueuedRunFromDashboard(taskId: string): Promise<void> {
  const updated = await stopTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

async function stopRunFromDashboard(taskId: string): Promise<void> {
  const updated = await stopTaskT3Run(taskId);
  if (updated.run) {
    dispatchRealtimeEvent({ type: "agent_run.updated", run: updated.run });
  }
}

/** Restarts a silent run. The control response reaches every view through `sendRunControl`'s realtime events. */
async function restartRunFromDashboard(taskId: string, runId: string): Promise<void> {
  await sendRunControl(
    taskId,
    { action: "restart", runId, requestId: crypto.randomUUID() },
    new AbortController().signal,
  );
}

/** A caller-supplied action, else the Worker API default in `cloudflare` mode. */
function orDefault<Action>(override: Action | undefined, fallback: Action, t3Available: boolean): Action | undefined {
  return override ?? (t3Available ? fallback : undefined);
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
      startT3Thread: orDefault(onStartT3Thread, startT3ThreadFromDashboard, t3Available),
      dispatchQueuedRun: orDefault(onDispatchQueuedRun, dispatchQueuedRunFromDashboard, t3Available),
      cancelQueuedRun: orDefault(onCancelQueuedRun, cancelQueuedRunFromDashboard, t3Available),
      stopRun: orDefault(onStopRun, stopRunFromDashboard, t3Available),
      restartRun: t3Available ? restartRunFromDashboard : undefined,
    }),
    [t3Available, onStartT3Thread, onDispatchQueuedRun, onCancelQueuedRun, onStopRun],
  );
}
