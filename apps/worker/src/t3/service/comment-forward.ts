import {
  type Comment,
  defaultIdGenerator,
  extractCommentAttachmentReferences,
  formatT3CommentAttachmentContext,
  isActiveAgentRunState,
  NotFoundError,
  parseT3RunCommentCommand,
  type StorageProvider,
  type T3CommentAttachmentInfo,
  taskCode,
} from "@bitig/core";
import type { T3ServiceDeps } from "./deps";
import { launchTaskInT3 } from "./launch";
import { resolveOriginatingTaskHostId } from "./originating-host";
import type { QueuedMessagePayload } from "./queue-payloads";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";

/** Author of the comments Bitig itself records on tasks (model switches, child sessions). */
export const T3_BITIG_COMMENT_AUTHOR = "bitig";

/** Shown as the comment author in the T3 prompt when the comment has no explicit author. */
export const DEFAULT_COMMENT_AUTHOR_LABEL = "a person";

export async function resolveCommentAttachments(
  storage: StorageProvider,
  taskId: string,
  body: string,
): Promise<T3CommentAttachmentInfo[]> {
  const refs = extractCommentAttachmentReferences(body);
  if (refs.length === 0) return [];
  try {
    const taskAttachments = await storage.getAttachments(taskId);
    const byId = new Map(taskAttachments.map((att) => [att.id, att]));
    return refs.map((ref) => byId.get(ref.id) ?? ref);
  } catch {
    return refs;
  }
}

/** Builds the follow-up prompt a T3 agent receives for a new comment on its task. */
export function buildT3CommentPrompt(input: {
  taskLabel: string;
  author: string;
  body: string;
  attachments?: readonly T3CommentAttachmentInfo[] | undefined;
}): string {
  const attachmentContext = formatT3CommentAttachmentContext(input.body, input.attachments);
  const base = `New comment on ${input.taskLabel} from ${input.author}:\n\n${input.body}`;
  return attachmentContext ? `${base}\n\n${attachmentContext}` : base;
}

export interface ForwardCommentToT3Options {
  /**
   * Whether an explicit `/t3 run` command in this comment is permitted to start a new T3 run (#BIT-166).
   * Must only be true when the caller is an authenticated human session (never MCP or an agent header).
   */
  readonly allowCommandLaunch?: boolean | undefined;
  readonly actor?: string | undefined;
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
  options?: ForwardCommentToT3Options,
): Promise<boolean> {
  if (comment.authorType !== "human") return false;
  if (!deps.encryptionKey) return false;

  const existingRun = await deps.store.getAgentRunByTaskId(comment.taskId);
  const command = parseT3RunCommentCommand(comment.body);
  if (command !== null) {
    if (options?.allowCommandLaunch === false) return false;
    if (existingRun && isActiveAgentRunState(existingRun.state)) return false;

    await launchTaskInT3(deps, {
      taskRef: comment.taskId,
      workspaceStrategy: command.workspaceStrategy,
      providerInstanceId: command.providerInstanceId,
      model: command.model,
      level: command.level,
      runtimeMode: command.runtimeMode,
      actor: options?.actor ?? comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
      requireActiveConnection: true,
    });
    return true;
  }

  if (!existingRun) return false;
  const targetHostId = await resolveOriginatingTaskHostId(deps, comment.taskId, existingRun);
  if (!(await deps.store.getConnection(targetHostId))) return false;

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

  const now = deps.now ? deps.now() : Date.now();
  const requestId = defaultIdGenerator();
  const payload: QueuedMessagePayload = {
    ...(targetHostId ? { hostId: targetHostId } : {}),
    prompt,
    clientRequestId: `${comment.id}:${requestId}`,
    taskLabel,
  };

  await deps.store.requests.enqueue({
    id: requestId,
    hostId: targetHostId,
    taskId: comment.taskId,
    kind: "message",
    payload: JSON.stringify(payload),
    now,
  });

  const dispatched = await dispatchQueuedTaskT3Run(deps, comment.taskId);
  if (!dispatched.dispatched && dispatched.run && deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: dispatched.run }).catch(() => undefined);
  }
  return true;
}
