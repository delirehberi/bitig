import { type AgentRun, type AgentRunState, NotFoundError, type T3TaskRunLiveResponse } from "@bitig/core";
import { recordRunSummary } from "../run-milestones";
import { currentTime, publishRun, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { afterRunStateChange } from "./run-state";
import { claimChildEnd } from "./child-state";
import { connectT3Host, ifT3Reachable } from "./connection";
import { isQueuedThreadId } from "./queue-payloads";

/** Run states in which a thread cannot be settled on archive because it is offline or not yet launched. */
const SETTLE_SKIPPED_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>(["offline", "queued"]);

/**
 * Marks the task's T3 thread as settled (`t3_thread_organize` with `action: "settle"`)
 * when a task is archived (#BIT-117). Returns whether the thread was settled; it is skipped
 * when T3 is not configured, the task has no run, or the run is offline or queued.
 */
export async function settleTaskT3Run(deps: T3ServiceDeps, taskId: string): Promise<boolean> {
  if (!deps.encryptionKey) return false;

  const existingRun = await deps.store.getAgentRunByTaskId(taskId);
  if (!existingRun) return false;
  if (SETTLE_SKIPPED_STATES.has(existingRun.state) || isQueuedThreadId(existingRun.threadId)) return false;

  const now = currentTime(deps);
  const mcpClient = await connectT3Host(deps, requireRecordedHostId(existingRun.hostId), now);

  await mcpClient.settleThread(existingRun.threadId);

  if (existingRun.state !== "finished") {
    const updatedRun =
      (await deps.store.updateAgentRunState(taskId, { state: "finished", now })) ?? existingRun;
    await recordRunSummary(deps, updatedRun);
    if (updatedRun.state !== existingRun.state) await publishRun(deps, updatedRun);
  }

  return true;
}

/**
 * Interrupts a run's thread unless its launch is still queued. While the run has other queued
 * requests, an unreachable host does not prevent the stop.
 */
export async function interruptRunThread(deps: T3ServiceDeps, run: AgentRun, now: number): Promise<void> {
  if (isQueuedThreadId(run.threadId)) return;
  const interrupt = async () => {
    const mcpClient = await connectT3Host(deps, requireRecordedHostId(run.hostId), now);
    await mcpClient.interruptThread(run.threadId);
  };
  await (run.state === "queued" ? ifT3Reachable(interrupt) : interrupt());
}

export async function stopTaskT3Run(
  deps: T3ServiceDeps,
  taskId: string,
): Promise<T3TaskRunLiveResponse> {
  const existingRun = await deps.store.getAgentRunByTaskId(taskId);
  if (!existingRun) {
    throw new NotFoundError("task", taskId);
  }
  const now = currentTime(deps);
  requireRecordedHostId(existingRun.hostId);
  await deps.store.requests.cancel(taskId, now);
  await interruptRunThread(deps, existingRun, now);

  // A person stopping an umbrella session also ends its wait on any running child tasks (#BIT-141, #BIT-189).
  for (const child of await deps.store.listAgentRunChildren(taskId)) {
    if (child.state === "running") await claimChildEnd(deps, child, { state: "stopped", now });
  }

  const stopped = { state: "stopped", now } as const;
  const { waitingForTaskId } = existingRun;
  const claimedRun = waitingForTaskId
    ? await deps.store.claimAgentRunWaitingFor(taskId, waitingForTaskId, stopped)
    : undefined;
  const updatedRun = claimedRun ?? (await deps.store.updateAgentRunState(taskId, stopped)) ?? existingRun;
  await publishRun(deps, updatedRun);
  await afterRunStateChange(deps, existingRun, updatedRun);
  return {
    run: updatedRun,
    pendingQuestions: [],
  };
}
