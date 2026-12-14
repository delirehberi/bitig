import type { AgentRun, T3TaskRunLiveResponse } from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { T3McpError } from "../client/errors";
import { omitFalsy } from "../records";
import { connectT3Host } from "./connection";
import { currentTime, publishRun, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { reconcileLimitedRun } from "./failover";
import { persistLiveGitMetadata, persistLiveRunUsage } from "./git-metadata";
import { enrichTaskRunLiveResponse } from "./next-steps";
import { isQueuedThreadId } from "./queue-payloads";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";
import { saveRunEndReason } from "./run-end-reason";
import { markRunState } from "./run-state";
import { finishRunSync, readableQuestions } from "./run-sync";
import { liveThreadState } from "./thread-state";
import { resolveUmbrellaRunState } from "./umbrella-run-state";

/** The run while its requests wait in the queue. */
async function queuedResponse(deps: T3ServiceDeps, run: AgentRun): Promise<T3TaskRunLiveResponse> {
  return { run: (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run, pendingQuestions: [] };
}

/** Delivers the task's queued requests. A T3 failure leaves the run as it was. */
async function dispatchPending(deps: T3ServiceDeps, run: AgentRun, mcpClient: T3McpClient): Promise<AgentRun> {
  try {
    return (await dispatchQueuedTaskT3Run(deps, run.taskId, mcpClient)).run ?? run;
  } catch (err) {
    if (!(err instanceof T3McpError)) throw err;
    return run;
  }
}

/** Reads the thread and stores what changed on the run. */
async function syncThread(
  deps: T3ServiceDeps,
  run: AgentRun,
  mcpClient: T3McpClient,
  now: number,
): Promise<T3TaskRunLiveResponse> {
  const live = await mcpClient.readThreadLiveStatus(run.threadId);
  const state = await resolveUmbrellaRunState(deps, run, liveThreadState(live));
  const stateUpdatedRun =
    state === run.state ? run : ((await deps.store.updateAgentRunState(run.taskId, { state, now })) ?? run);
  const timedRun = await persistLiveRunUsage(
    deps,
    await persistLiveGitMetadata(deps, stateUpdatedRun, live.gitMetadata, now),
    live.runUsage,
    now,
  );
  const updatedRun = await saveRunEndReason(deps, timedRun, { turnEnd: live.turnEnd, now });
  if (updatedRun !== run) await publishRun(deps, updatedRun);

  const { pendingRequestId, pendingQuestions, pendingRequestUnreadable, stopReason } = live;
  const synced = await finishRunSync(deps, run, updatedRun, {
    pendingQuestions: readableQuestions(live),
    stopReason,
    now,
  });
  return {
    run: synced.run,
    ...omitFalsy({
      task: synced.needsHumanChanged && synced.task,
      pendingRequestId,
      pendingRequestUnreadable,
      stopReason,
    }),
    pendingQuestions,
  };
}

/** Brings the stored run up to date with its host. */
async function syncLiveRun(deps: T3ServiceDeps, storedRun: AgentRun, hostId: string): Promise<T3TaskRunLiveResponse> {
  const { taskId } = storedRun;
  const now = currentTime(deps);
  const hasPending = (await deps.store.requests.hasPending(taskId)) || storedRun.state === "queued";
  const mcpClient = await connectT3Host(deps, hostId, now).catch(() => undefined);
  if (!mcpClient) {
    const run = await markRunState(deps, storedRun, hasPending ? "queued" : "offline", now);
    return { run, pendingQuestions: [] };
  }

  const run = hasPending ? await dispatchPending(deps, storedRun, mcpClient) : storedRun;
  if ((await deps.store.requests.hasPending(taskId)) || isQueuedThreadId(run.threadId)) {
    return queuedResponse(deps, run);
  }
  try {
    return await syncThread(deps, run, mcpClient, now);
  } catch (err) {
    if (!(err instanceof T3McpError)) throw err;
    if (await deps.store.requests.hasPending(taskId)) return queuedResponse(deps, run);
    return { run: await markRunState(deps, run, "offline", now), pendingQuestions: [] };
  }
}

/**
 * Checks the live T3 thread status when a task is opened.
 * Updates run state and Git metadata in D1, broadcasts `agent_run.updated` if changed, and syncs
 * interactive T3 pending questions into `task.needsHuman` (#BIT-255), while NEVER mutating the
 * Bitig task's status (`in_progress`, `done`, `archived`).
 */
export async function getTaskT3RunLiveStatus(deps: T3ServiceDeps, taskId: string): Promise<T3TaskRunLiveResponse> {
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run) {
    return enrichTaskRunLiveResponse(deps, taskId, { run: null, pendingQuestions: [] });
  }
  if (run.state === "limited") {
    const reconciled = await reconcileLimitedRun(deps, run);
    return enrichTaskRunLiveResponse(deps, taskId, { run: reconciled, pendingQuestions: [] }, reconciled.hostId);
  }
  const hostId = requireRecordedHostId(run.hostId);
  return enrichTaskRunLiveResponse(deps, taskId, await syncLiveRun(deps, run, hostId), hostId);
}
