import { NotFoundError, type T3TaskRunLiveResponse, type Task } from "@bitig/core";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { afterRunStateChange } from "./run-state";

export async function respondToTaskT3Request(
  deps: T3ServiceDeps,
  taskId: string,
  input: {
    requestId: string;
    answers: Record<string, string | string[]>;
    actor?: string | undefined;
  },
): Promise<T3TaskRunLiveResponse> {
  const existingRun = await deps.store.getAgentRunByTaskId(taskId);
  if (!existingRun) {
    throw new NotFoundError("task", taskId);
  }
  const now = deps.now ? deps.now() : Date.now();
  const targetHostId = await resolveOriginatingTaskHostId(deps, taskId, existingRun);
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now,
  });

  await mcpClient.respondToPendingRequest({
    threadId: existingRun.threadId,
    requestId: input.requestId,
    answers: input.answers,
  });

  const updatedRun =
    (await deps.store.updateAgentRunState(taskId, { state: "working", now })) ?? existingRun;
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
  }

  let updatedTask: Task | undefined;
  const currentTask = await deps.storage.getTask(taskId);
  if (currentTask && !FINISHED_TASK_STATUSES.has(currentTask.status) && currentTask.needsHuman !== undefined) {
    updatedTask = await deps.storage.updateTask(
      currentTask.id,
      { needsHuman: null },
      { actor: input.actor ?? "you" },
    );
  }
  let reconciledUmbrella = false;
  try {
    const reconciled = await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, taskId, {
      actor: input.actor ?? "you",
      now,
    });
    reconciledUmbrella = reconciled.clearedParentIds.length > 0 || reconciled.restoredParentIds.length > 0;
  } catch (error) {
    console.error("reconciling umbrella after pending request answer failed", {
      taskId,
      error,
    });
  }
  await afterRunStateChange(deps, existingRun, updatedRun, undefined, {
    forceWorkQueueDispatch: updatedTask !== undefined || reconciledUmbrella,
  });

  return {
    run: updatedRun,
    ...(updatedTask ? { task: updatedTask } : {}),
    pendingQuestions: [],
  };
}
