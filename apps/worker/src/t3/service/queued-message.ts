import { type AgentRun, buildT3ModelSwitchNotice } from "@bitig/core";
import { T3_MODEL_SWITCH_COMMENT_AUTHOR } from "./comment-author";
import { publishRun, type T3ServiceDeps } from "./deps";
import { addModelSwitchComment, switchT3ThreadModel } from "./model-switch";
import { isQueuedThreadId, type QueuedMessagePayload } from "./queue-payloads";
import { finishDelivered, markAttempted, type QueuedDelivery } from "./queued-delivery";

/** Switches the thread to the model the message asks for. Resolves to the new model's label after a switch. */
async function switchQueuedModel(
  deps: T3ServiceDeps,
  payload: QueuedMessagePayload,
  run: AgentRun,
  { mcpClient, now, progress }: QueuedDelivery,
): Promise<string | undefined> {
  const selection = payload.modelSelection;
  if (!selection) return undefined;
  const switched = await switchT3ThreadModel(mcpClient, run.threadId, run, selection);
  if (!switched) return undefined;
  await deps.store.updateAgentRunModel(run.taskId, { selection, now });
  progress.switchComment = await addModelSwitchComment(
    deps,
    run.taskId,
    switched,
    payload.actor ?? T3_MODEL_SWITCH_COMMENT_AUTHOR,
  );
  return switched.to;
}

/** Sends a queued message to the task's thread. Resolves `false` when the drain of this task has to stop. */
export async function deliverQueuedMessage(deps: T3ServiceDeps, delivery: QueuedDelivery): Promise<boolean> {
  const { claimed, mcpClient, now } = delivery;
  const { task_id: taskId } = claimed;
  const payload = JSON.parse(claimed.payload) as QueuedMessagePayload;
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run || isQueuedThreadId(run.threadId)) {
    await deps.store.requests.finish(claimed, "queued", now);
    return false;
  }

  const switchedTo = await switchQueuedModel(deps, payload, run, delivery);
  if (!(await markAttempted(deps, delivery))) return false;

  await mcpClient.sendThreadMessage({
    threadId: run.threadId,
    prompt:
      switchedTo && payload.taskLabel
        ? `${buildT3ModelSwitchNotice(payload.taskLabel, switchedTo)}\n\n${payload.prompt}`
        : payload.prompt,
    clientRequestId: payload.clientRequestId,
  });
  await finishDelivered(deps, delivery);
  await publishRun(deps, await deps.store.getAgentRunByTaskId(taskId));
  return true;
}
