import type { AgentRun } from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { omitFalsy } from "../records";
import { publishRunChild, type T3ServiceDeps } from "./deps";
import { preserveRecordedGit, recordedGitMetadata } from "./launch-checkout";
import { type LaunchPlan, launchRunColumns, moveTaskToInProgress } from "./launch-plan";
import type { LaunchTaskInT3Result } from "./launch-target";
import { isQueuedThreadId, type QueuedLaunchPayload, queuedThreadId } from "./queue-payloads";
import { deliverQueuedRequests, requirePersistedRun } from "./queued-dispatch";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

function queuedLaunchPayload(plan: LaunchPlan, existingRun: AgentRun | undefined): QueuedLaunchPayload {
  const { target, options } = plan;
  const { task, code, parent, hostId, t3ProjectId, hierarchyMode } = target;
  const replacesThread = existingRun && !isQueuedThreadId(existingRun.threadId) && !plan.queueReserved;
  return {
    ...plan.thread,
    ...plan.selection,
    hostId,
    t3ProjectId,
    clientRequestId: plan.clientRequestId(existingRun),
    settleThreadId: replacesThread ? existingRun.threadId : undefined,
    settleThreadPriorState: replacesThread ? existingRun.state : undefined,
    ...omitFalsy({
      explicitProviderInstanceId: options.providerInstanceId,
      explicitModel: options.model,
      explicitOptions: options.options,
      explicitLevel: options.level,
      runtimeMode: options.runtimeMode,
    }),
    ...(parent
      ? {
          parentTaskId: parent.task.id,
          childLabel: code ?? task.id,
          childTitle: task.title,
        }
      : {}),
    hierarchyMode,
    ...plan.role,
    actor: plan.actor,
  };
}

/** Stores the launch durably, then delivers it when the host is reachable (#BIT-161). */
export async function queueLaunch(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient | undefined,
  plan: LaunchPlan,
): Promise<LaunchTaskInT3Result> {
  const { task, code, parent, hostId, now } = plan.target;
  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  const priorGit = recordedGitMetadata(existingRun);
  const updatedTask = await moveTaskToInProgress(deps, plan);
  const queuedThread = queuedThreadId(plan.runId);

  await deps.store.requests.enqueue({
    id: plan.runId,
    hostId,
    taskId: task.id,
    kind: "launch",
    payload: JSON.stringify(queuedLaunchPayload(plan, existingRun)),
    now,
    launch: { ...launchRunColumns(plan), threadId: queuedThread, state: "queued" },
  });
  await preserveRecordedGit(deps, { taskId: task.id, id: plan.runId, threadId: queuedThread }, priorGit, now);

  if (parent) {
    const addedChild = await deps.store.addAgentRunChild({
      parentTaskId: parent.task.id,
      childTaskId: task.id,
      state: "running",
      branch: plan.thread.branch,
      startedAt: now,
    });
    if (!mcpClient) await publishRunChild(deps, addedChild);
  }

  const delivery = await deliverQueuedRequests(deps, task.id, mcpClient);
  if (parent && !delivery.dispatched) {
    await syncParentWaitingSubagentState(deps, parent.task.id, now);
  }
  return { run: requirePersistedRun(delivery.run), task: updatedTask, ...omitFalsy({ code }) };
}
