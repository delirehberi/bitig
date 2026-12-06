import {
  type AgentRun,
  buildT3ModelSwitchNotice,
  type Comment,
  defaultIdGenerator,
  type T3ModelSelection,
  taskCode,
} from "@bitig/core";
import {
  addReplyComment,
  type ReplyTarget,
  type ReplyToTaskT3RunInput,
  type ReplyToTaskT3RunResult,
  resolveReplyTarget,
} from "./reply-target";
import { replyInFreshSession } from "./reply-fresh-session";
import { deliverQueuedRequests } from "./queued-dispatch";
import { isQueuedThreadId, type QueuedMessagePayload } from "./queue-payloads";
import { addModelSwitchComment, switchT3ThreadModel } from "./model-switch";
import type { T3ServiceDeps } from "./deps";
import { ifT3Reachable } from "./connection";
import { buildT3CommentPrompt, resolveCommentAttachments } from "./comment-prompt";
import { DEFAULT_COMMENT_AUTHOR_LABEL } from "./comment-author";
import { omitFalsy } from "../records";
import type { T3McpClient } from "../client/client";

/** How far a reply got with the model switch it asks for. */
interface ReplyModelSwitch {
  readonly mcpClient: T3McpClient | undefined;
  readonly run: AgentRun;
  /** Label of the new model, when the thread was switched right away. */
  readonly switchedTo?: string | undefined;
  readonly switchComment?: Comment | undefined;
  /** The switch to do on delivery, when it could not be done right away. */
  readonly queuedSelection?: T3ModelSelection | undefined;
}

/** Switches the model right away when nothing is queued before the reply; otherwise leaves it to the delivery. */
async function switchReplyModel(
  deps: T3ServiceDeps,
  { task, run, mcpClient, now }: ReplyTarget,
  { modelSelection: selection, actor }: ReplyToTaskT3RunInput,
): Promise<ReplyModelSwitch> {
  const hasPriorRequests = await deps.store.requests.hasPending(task.id);
  if (!selection || !mcpClient || hasPriorRequests || isQueuedThreadId(run.threadId)) {
    return { mcpClient, run, queuedSelection: selection };
  }
  const result = await ifT3Reachable(() => switchT3ThreadModel(mcpClient, run.threadId, run, selection));
  if (!result) return { mcpClient: undefined, run, queuedSelection: selection };
  const switched = result.value;
  if (!switched) return { mcpClient, run };
  return {
    mcpClient,
    run: (await deps.store.updateAgentRunModel(task.id, { selection, now })) ?? run,
    switchedTo: switched.to,
    switchComment: await addModelSwitchComment(deps, task.id, switched, actor),
  };
}

async function replyInThread(
  deps: T3ServiceDeps,
  target: ReplyTarget,
  input: ReplyToTaskT3RunInput,
): Promise<ReplyToTaskT3RunResult> {
  const { task, hostId, now } = target;
  const { mcpClient, run, switchedTo, ...modelSwitch } = await switchReplyModel(deps, target, input);
  const comment = await addReplyComment(deps, task.id, input);
  const [project, attachments] = await Promise.all([
    deps.storage.getProject(task.projectId),
    resolveCommentAttachments(deps.storage, task.id, comment.body),
  ]);
  const taskLabel = taskCode(task, project ?? undefined) ?? `"${task.title}"`;
  const author = comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL;
  const replyPrompt = buildT3CommentPrompt({ taskLabel, author, body: comment.body, attachments });
  const requestId = defaultIdGenerator();
  const messagePayload: QueuedMessagePayload = {
    hostId,
    prompt: switchedTo ? `${buildT3ModelSwitchNotice(taskLabel, switchedTo)}\n\n${replyPrompt}` : replyPrompt,
    clientRequestId: `${comment.id}:${requestId}`,
    modelSelection: modelSwitch.queuedSelection,
    actor: input.actor,
    taskLabel,
  };
  await deps.store.requests.enqueue({
    id: requestId,
    hostId,
    taskId: task.id,
    kind: "reply",
    payload: JSON.stringify(messagePayload),
    now,
  });

  const delivery = await deliverQueuedRequests(deps, task.id, mcpClient);
  const switchComment = modelSwitch.switchComment ?? delivery.switchComment;
  return { comment, ...omitFalsy({ switchComment }), run: delivery.run ?? run };
}

/**
 * A person's reply to a task's T3 thread (#BIT-119, #BIT-165, #BIT-161).
 *
 * Always routes to `existingRun.hostId` (the originating host where the task run lives) so
 * reattaching a project to another host never reroutes historical thread replies (#BIT-147).
 */
export async function replyToTaskT3Run(
  deps: T3ServiceDeps,
  taskRef: string,
  input: ReplyToTaskT3RunInput,
): Promise<ReplyToTaskT3RunResult> {
  const target = await resolveReplyTarget(deps, taskRef);
  return input.freshSession ? replyInFreshSession(deps, target, input) : replyInThread(deps, target, input);
}
