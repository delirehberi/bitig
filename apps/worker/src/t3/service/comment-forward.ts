import {
  type Comment,
  defaultIdGenerator,
  isActiveAgentRunState,
  NotFoundError,
  type ParsedT3RunCommand,
  parseT3RunCommentCommand,
  taskCode,
} from "@bitig/core";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";
import type { QueuedMessagePayload } from "./queue-payloads";
import { launchTaskInT3 } from "./launch";
import { currentTime, publishRun, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { buildT3CommentPrompt, resolveCommentAttachments } from "./comment-prompt";
import { DEFAULT_COMMENT_AUTHOR_LABEL } from "./comment-author";

export interface ForwardCommentToT3Options {
  /**
   * Whether an explicit `/t3 run` command in this comment is permitted to start a new T3 run (#BIT-166).
   * Must only be true when the caller is an authenticated human session (never MCP or an agent header).
   */
  readonly allowCommandLaunch?: boolean | undefined;
  readonly actor?: string | undefined;
}

async function queueCommentMessage(deps: T3ServiceDeps, comment: Comment, hostId: string): Promise<void> {
  const task = await deps.storage.getTask(comment.taskId);
  if (!task) {
    throw new NotFoundError("task", comment.taskId);
  }
  const [project, attachments] = await Promise.all([
    deps.storage.getProject(task.projectId),
    resolveCommentAttachments(deps.storage, task.id, comment.body),
  ]);
  const taskLabel = taskCode(task, project ?? undefined) ?? `"${task.title}"`;
  const prompt = buildT3CommentPrompt({
    taskLabel,
    author: comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
    body: comment.body,
    attachments,
  });
  const requestId = defaultIdGenerator();
  const payload: QueuedMessagePayload = {
    hostId,
    prompt,
    clientRequestId: `${comment.id}:${requestId}`,
    taskLabel,
  };
  await deps.store.requests.enqueue({
    id: requestId,
    hostId,
    taskId: comment.taskId,
    kind: "message",
    payload: JSON.stringify(payload),
    now: currentTime(deps),
  });
}

/** Starts a run for a `/t3 run` comment, unless the caller may not or the task already has an active run. */
async function launchFromCommand(
  deps: T3ServiceDeps,
  comment: Comment,
  command: ParsedT3RunCommand,
  options: ForwardCommentToT3Options,
): Promise<boolean> {
  if (options.allowCommandLaunch === false) return false;
  const existingRun = await deps.store.getAgentRunByTaskId(comment.taskId);
  if (existingRun && isActiveAgentRunState(existingRun.state)) return false;
  await launchTaskInT3(deps, {
    taskRef: comment.taskId,
    workspaceStrategy: command.workspaceStrategy,
    providerInstanceId: command.providerInstanceId,
    model: command.model,
    level: command.level,
    runtimeMode: command.runtimeMode,
    actor: options.actor ?? comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
    requireActiveConnection: true,
  });
  return true;
}

/**
 * Forwards a person's comment to the task's T3 thread so a waiting agent continues with it,
 * or launches a new T3 run when an authenticated human comment starts with `/t3 run` on an
 * approved, unblocked task with no active run (#BIT-166).
 *
 * When the T3 host is offline or the task's run is already queued, follow-up comment prompts are
 * durably queued in D1 and dispatched once on reconnect (#BIT-161).
 * Agent comments are never forwarded and never launch a run.
 */
export async function forwardCommentToT3Run(
  deps: T3ServiceDeps,
  comment: Comment,
  options: ForwardCommentToT3Options = {},
): Promise<boolean> {
  if (comment.authorType !== "human" || !deps.encryptionKey) return false;

  const command = parseT3RunCommentCommand(comment.body);
  if (command !== null) return launchFromCommand(deps, comment, command, options);

  const existingRun = await deps.store.getAgentRunByTaskId(comment.taskId);
  if (!existingRun) return false;
  const hostId = requireRecordedHostId(existingRun.hostId);
  if (!(await deps.store.getConnection(hostId))) return false;

  await queueCommentMessage(deps, comment, hostId);
  const { dispatched, run } = await dispatchQueuedTaskT3Run(deps, comment.taskId);
  if (!dispatched) await publishRun(deps, run ?? undefined);
  return true;
}
