import { type AgentRunState, NotFoundError, type T3TaskRunLiveResponse } from "@bitig/core";
import { recordRunSummary } from "../run-milestones";
import type { T3McpClient } from "../client";
import { createActiveT3McpClient, isQueueableT3Error } from "./connection";
import { publishRunChild, type T3ServiceDeps } from "./deps";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { afterRunStateChange } from "./run-state";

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
  if (SETTLE_SKIPPED_STATES.has(existingRun.state) || existingRun.threadId.startsWith("queued:")) return false;

  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingTaskHostId(deps, taskId, existingRun);
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now,
  });

  await mcpClient.settleThread(existingRun.threadId);

  if (existingRun.state !== "finished") {
    const updatedRun =
      (await deps.store.updateAgentRunState(taskId, { state: "finished", now })) ?? existingRun;
    await recordRunSummary(deps, updatedRun);
    if (updatedRun.state !== existingRun.state && deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
    }
  }

  return true;
}

export async function stopTaskT3Run(
  deps: T3ServiceDeps,
  taskId: string,
): Promise<T3TaskRunLiveResponse> {
  const existingRun = await deps.store.getAgentRunByTaskId(taskId);
  if (!existingRun) {
    throw new NotFoundError("task", taskId);
  }
  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingTaskHostId(deps, taskId, existingRun);
  const hasQueuedLaunchOnly = existingRun.threadId.startsWith("queued:");
  await deps.store.requests.cancel(taskId, now);

  if (!hasQueuedLaunchOnly) {
    let mcpClient: T3McpClient | undefined;
    try {
      mcpClient = await createActiveT3McpClient({
        store: deps.store,
        encryptionKey: deps.encryptionKey,
        hostId: targetHostId,
        fetchFn: deps.fetchFn,
        now,
      });
    } catch (err) {
      if (existingRun.state !== "queued" || !isQueueableT3Error(err)) {
        throw err;
      }
      mcpClient = undefined;
    }

    if (mcpClient) {
      try {
        await mcpClient.interruptThread(existingRun.threadId);
      } catch (err) {
        if (existingRun.state !== "queued" || !isQueueableT3Error(err)) {
          throw err;
        }
      }
    }
  }

  // A person stopping an umbrella session also ends its wait on any running child tasks (#BIT-141, #BIT-189).
  const parentChildren = await deps.store.listAgentRunChildren(taskId);
  for (const child of parentChildren) {
    if (child.state === "running") {
      const claimed = await deps.store.claimAgentRunChild(taskId, child.childTaskId, { state: "stopped", now });
      await publishRunChild(deps, claimed);
    }
  }

  const updatedRun =
    (existingRun.waitingForTaskId
      ? await deps.store.claimAgentRunWaitingFor(taskId, existingRun.waitingForTaskId, { state: "stopped", now })
      : undefined) ??
    (await deps.store.updateAgentRunState(taskId, { state: "stopped", now })) ??
    existingRun;
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
  }
  await afterRunStateChange(deps, existingRun, updatedRun);
  return {
    run: updatedRun,
    pendingQuestions: [],
  };
}
