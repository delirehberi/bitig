import {
  type AgentRun,
  isActiveAgentRunState,
  NotFoundError,
  resolveTaskRef,
  type StopUmbrellaChildrenResponse,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { recordRunSummary } from "../run-milestones";
import { createActiveT3McpClient, isQueueableT3Error } from "./connection";
import { publishRunChild, type T3ServiceDeps } from "./deps";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { afterRunStateChange } from "./run-state";

/**
 * Stops every active child T3 session running under `parentTaskRef` in a single coordinated
 * batch transition (#BIT-191).
 */
export async function stopAllUmbrellaChildren(
  deps: T3ServiceDeps,
  parentTaskRef: string,
): Promise<StopUmbrellaChildrenResponse> {
  const now = deps.now ? deps.now() : Date.now();
  const parentTaskId = await resolveTaskRef(deps.storage, parentTaskRef);
  const parentTask = await deps.storage.getTask(parentTaskId);
  if (!parentTask) {
    throw new NotFoundError("task", parentTaskId);
  }

  const [childRows, allRuns] = await Promise.all([
    deps.store.listAgentRunChildren(parentTask.id),
    deps.store.listAgentRuns(),
  ]);

  const candidateChildIds = new Set<string>();
  for (const row of childRows) {
    if (row.state === "running") {
      candidateChildIds.add(row.childTaskId);
    }
  }
  for (const run of allRuns) {
    if (run.parentTaskId === parentTask.id && isActiveAgentRunState(run.state)) {
      candidateChildIds.add(run.taskId);
    }
  }

  const activeChildRuns: AgentRun[] = [];
  for (const childId of candidateChildIds) {
    const run = await deps.store.getAgentRunByTaskId(childId);
    if (run && isActiveAgentRunState(run.state)) {
      activeChildRuns.push(run);
    }
  }

  if (activeChildRuns.length === 0) {
    return { stoppedTaskIds: [] };
  }

  const stoppedPairs: { existing: AgentRun; updated: AgentRun }[] = [];

  for (const existingRun of activeChildRuns) {
    const hasQueuedLaunchOnly = existingRun.threadId.startsWith("queued:");
    await deps.store.requests.cancel(existingRun.taskId, now);
    if (!hasQueuedLaunchOnly && existingRun.state !== "offline") {
      const targetHostId = await resolveOriginatingTaskHostId(deps, existingRun.taskId, existingRun);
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

    const updatedRun =
      (await deps.store.updateAgentRunState(existingRun.taskId, { state: "stopped", now })) ?? existingRun;
    if (deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
    }
    await recordRunSummary(deps, updatedRun);
    stoppedPairs.push({ existing: existingRun, updated: updatedRun });
  }

  // Claim all except the final child row first so the final `afterRunStateChange` sees the full
  // batch ended and hands back once.
  for (let i = 0; i < stoppedPairs.length - 1; i++) {
    const pair = stoppedPairs[i];
    if (!pair) continue;
    const claimed = await deps.store.claimAgentRunChild(parentTask.id, pair.existing.taskId, {
      state: "stopped",
      ...(pair.updated.branch !== undefined ? { branch: pair.updated.branch } : {}),
      ...(pair.updated.headSha !== undefined ? { headSha: pair.updated.headSha } : {}),
      now,
    });
    await publishRunChild(deps, claimed);
  }

  const lastPair = stoppedPairs.at(-1);
  if (lastPair) {
    await afterRunStateChange(deps, lastPair.existing, lastPair.updated);
    const remainingRow = await deps.store.getAgentRunChild(parentTask.id, lastPair.existing.taskId);
    if (remainingRow?.state === "running") {
      const claimed = await deps.store.claimAgentRunChild(parentTask.id, lastPair.existing.taskId, {
        state: "stopped",
        ...(lastPair.updated.branch !== undefined ? { branch: lastPair.updated.branch } : {}),
        ...(lastPair.updated.headSha !== undefined ? { headSha: lastPair.updated.headSha } : {}),
        now,
      });
      await publishRunChild(deps, claimed);
    }
  }

  return {
    stoppedTaskIds: stoppedPairs.map((pair) => pair.existing.taskId),
  };
}
