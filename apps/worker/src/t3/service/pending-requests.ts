import { NotFoundError, type T3TaskRunLiveResponse, type Task } from "@bitig/core";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { connectT3Host } from "./connection";
import { currentTime, publishRun, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { afterRunStateChange } from "./run-state";

/** Clears `needsHuman` on an open task. Resolves to the task when there was something to clear. */
async function clearNeedsHuman(deps: T3ServiceDeps, taskId: string, actor: string): Promise<Task | undefined> {
  const task = await deps.storage.getTask(taskId);
  if (!task || FINISHED_TASK_STATUSES.has(task.status) || task.needsHuman === undefined) return undefined;
  return deps.storage.updateTask(task.id, { needsHuman: null }, { actor });
}

/** Resolves to whether an umbrella task changed. A failure is logged, because the answer already reached T3. */
async function reconcileAnsweredChild(
  deps: T3ServiceDeps,
  taskId: string,
  options: { readonly actor: string; readonly now: number },
): Promise<boolean> {
  try {
    const { clearedParentIds, restoredParentIds } = await reconcileUmbrellaAfterChildNeedsHumanResolved(
      deps,
      taskId,
      options,
    );
    return clearedParentIds.length > 0 || restoredParentIds.length > 0;
  } catch (error) {
    console.error("reconciling umbrella after pending request answer failed", {
      taskId,
      error,
    });
    return false;
  }
}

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
  const { requestId, answers, actor = "you" } = input;
  const now = currentTime(deps);
  const mcpClient = await connectT3Host(deps, requireRecordedHostId(existingRun.hostId), now);
  await mcpClient.respondToPendingRequest({ threadId: existingRun.threadId, requestId, answers });

  const updatedRun =
    (await deps.store.updateAgentRunState(taskId, { state: "working", now })) ?? existingRun;
  await publishRun(deps, updatedRun);

  const updatedTask = await clearNeedsHuman(deps, taskId, actor);
  const reconciledUmbrella = await reconcileAnsweredChild(deps, taskId, { actor, now });
  await afterRunStateChange(deps, existingRun, updatedRun, {
    forceWorkQueueDispatch: updatedTask !== undefined || reconciledUmbrella,
  });

  return {
    run: updatedRun,
    ...(updatedTask ? { task: updatedTask } : {}),
    pendingQuestions: [],
  };
}
