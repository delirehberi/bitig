import {
  type AgentRun,
  buildT3LaunchPrompt,
  buildT3ModelSwitchComment,
  buildT3ModelSwitchNotice,
  canSwitchT3Model,
  type Comment,
  DEFAULT_HIERARCHY_MODE,
  defaultIdGenerator,
  deriveLiveAgentRunState,
  formatT3ModelSelection,
  type HierarchyMode,
  isActiveAgentRunState,
  isSameT3ModelSelection,
  loadLaunchPromptAttachments,
  NotFoundError,
  resolveTaskRef,
  type T3GitMetadata,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  type T3WorkspaceStrategy,
  taskCode,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { T3ModelSwitchConflictError } from "../runtime";
import { loadActiveApprovalGates } from "../approvals";
import {
  buildT3CommentPrompt,
  DEFAULT_COMMENT_AUTHOR_LABEL,
  resolveCommentAttachments,
} from "./comment-forward";
import { createActiveT3McpClient, isQueueableT3Error, requireT3ConnectionForQueue } from "./connection";
import { makeValidationIssue, type T3ServiceDeps } from "./deps";
import { storedT3ModelSelection, switchT3ThreadModel, T3_MODEL_SWITCH_COMMENT_AUTHOR } from "./model-switch";
import { resolveOriginatingTaskHostId } from "./originating-host";
import type { QueuedLaunchPayload, QueuedMessagePayload } from "./queue-payloads";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";
import { latestCheckpoint } from "./runs-live";
import { labelTask } from "./umbrella-parent";

export interface ReplyToTaskT3RunInput {
  body: string;
  author?: string | undefined;
  modelSelection?: T3ModelSelection | undefined;
  /**
   * When true, settles the existing T3 thread and launches a fresh checkpoint-seeded T3 thread
   * for the follow-up reply instead of reusing the long-running thread (#BIT-165).
   */
  freshSession?: boolean | undefined;
  actor: string;
}

export interface ReplyToTaskT3RunResult {
  comment: Comment;
  /** The "Model switched from X to Y" comment, when the reply switched the thread's model. */
  switchComment?: Comment | undefined;
  run: AgentRun;
}

function extractPriorGitMetadata(run: AgentRun): T3GitMetadata | undefined {
  const metadata: T3GitMetadata = {
    ...(run.branch !== undefined ? { branch: run.branch } : {}),
    ...(run.headSha !== undefined ? { headSha: run.headSha } : {}),
    ...(run.diffStat !== undefined ? { diffStat: run.diffStat } : {}),
    ...(run.pullRequestUrls !== undefined ? { pullRequestUrls: run.pullRequestUrls } : {}),
  };
  return Object.keys(metadata).length > 0 ? metadata : undefined;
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
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    throw new NotFoundError("task", taskId);
  }
  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  if (!existingRun) {
    makeValidationIssue("taskId", "This task has no T3 thread. Start it in T3 first.");
  }

  const targetHostId = await resolveOriginatingTaskHostId(deps, task.id, existingRun);
  const connection = await requireT3ConnectionForQueue({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
  });
  const resolvedHostId = targetHostId ?? connection.id;

  const now = deps.now ? deps.now() : Date.now();
  let mcpClient: T3McpClient | undefined;
  try {
    mcpClient = await createActiveT3McpClient({
      store: deps.store,
      encryptionKey: deps.encryptionKey,
      hostId: resolvedHostId,
      fetchFn: deps.fetchFn,
      now,
    });
  } catch (err) {
    if (!isQueueableT3Error(err)) {
      throw err;
    }
    mcpClient = undefined;
  }

  if (input.freshSession) {
    if (mcpClient && !existingRun.threadId.startsWith("queued:")) {
      try {
        const live = await mcpClient.readThreadLiveStatus(existingRun.threadId);
        const liveState = deriveLiveAgentRunState({
          thread: live.thread,
          recentRuns: live.recentRuns,
          pendingRequestIds: live.pendingRequestIds,
        });
        const midTurn = Boolean(live.thread?.activeRunId) && liveState !== "waiting_for_approval";
        if (!canSwitchT3Model(liveState) || midTurn) {
          throw new T3ModelSwitchConflictError(midTurn ? "working" : liveState);
        }
      } catch (err) {
        if (!isQueueableT3Error(err)) {
          throw err;
        }
        mcpClient = undefined;
      }
    }

    let switchComment: Comment | undefined;
    let targetModel = existingRun.model;
    let targetProviderInstanceId = existingRun.providerInstanceId;
    let targetOptions: readonly T3ModelSelectionOption[] | undefined = existingRun.modelOptions;

    if (input.modelSelection) {
      const selection = input.modelSelection;
      let current: T3ModelSelection | undefined;
      if (mcpClient && !existingRun.threadId.startsWith("queued:")) {
        try {
          current = await mcpClient.readThreadModel(existingRun.threadId);
        } catch (err) {
          if (!isQueueableT3Error(err)) {
            throw err;
          }
          mcpClient = undefined;
        }
      }
      const known = current ?? storedT3ModelSelection(existingRun);
      targetModel = selection.model;
      targetProviderInstanceId = selection.providerInstanceId;
      targetOptions = selection.options;
      if (!known || !isSameT3ModelSelection(known, selection)) {
        const fromLabel = formatT3ModelSelection(
          known ?? { ...(existingRun.model ? { model: existingRun.model } : {}) },
        );
        const toLabel = formatT3ModelSelection(selection);
        switchComment = await deps.storage.addComment(
          {
            taskId: task.id,
            body: buildT3ModelSwitchComment(fromLabel, toLabel),
            authorType: "agent",
            author: T3_MODEL_SWITCH_COMMENT_AUTHOR,
          },
          { actor: input.actor },
        );
      }
    }

    const fallbackParentId =
      !existingRun.parentTaskId && task.parentId && task.parentId !== task.id ? task.parentId : undefined;
    const umbrellaTaskId = existingRun.parentTaskId ?? fallbackParentId;
    const [project, priorComments, checkpoint, parentTask, fallbackParentTask, promptAttachments, approvalGates] =
      await Promise.all([
        deps.storage.getProject(task.projectId),
        deps.storage.getComments(task.id),
        latestCheckpoint(deps.storage, task.id),
        existingRun.parentTaskId ? deps.storage.getTask(existingRun.parentTaskId) : Promise.resolve(null),
        fallbackParentId ? deps.storage.getTask(fallbackParentId) : Promise.resolve(null),
        loadLaunchPromptAttachments(deps.storage, {
          taskId: task.id,
          ...(umbrellaTaskId ? { umbrellaTaskId } : {}),
        }),
        loadActiveApprovalGates(deps, task),
      ]);
    const parentLabel = parentTask ? await labelTask(deps.storage, parentTask) : undefined;
    const umbrellaTaskCode =
      parentLabel ??
      (fallbackParentTask
        ? (taskCode(fallbackParentTask, project ?? undefined) ??
          (await labelTask(deps.storage, fallbackParentTask)))
        : undefined);

    const comment = await deps.storage.addComment(
      {
        taskId: task.id,
        body: input.body,
        authorType: "human",
        ...(input.author ? { author: input.author } : {}),
      },
      { actor: input.actor },
    );

    const followUpAttachments = await resolveCommentAttachments(deps.storage, task.id, comment.body);
    const code = taskCode(task, project ?? undefined);
    const gitMetadataRunId = defaultIdGenerator();
    const priorGitMetadata = extractPriorGitMetadata(existingRun);
    const workspaceStrategy: T3WorkspaceStrategy = existingRun.workspaceStrategy ?? "worktree";
    const builtPrompt = buildT3LaunchPrompt({
      gitMetadataRunId,
      task,
      ...(code ? { taskCode: code } : {}),
      ...(project ? { projectName: project.name } : {}),
      comments: priorComments,
      ...(promptAttachments.taskAttachments.length > 0
        ? { attachments: promptAttachments.taskAttachments }
        : {}),
      ...(promptAttachments.umbrellaAttachments.length > 0
        ? { umbrellaAttachments: promptAttachments.umbrellaAttachments }
        : {}),
      ...(parentLabel ? { parentTaskCode: parentLabel } : {}),
      ...(umbrellaTaskCode ? { umbrellaTaskCode } : {}),
      checkpoint: checkpoint ?? null,
      ...(priorGitMetadata ? { priorGitMetadata } : {}),
      followUpComment: {
        author: comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
        body: comment.body,
        ...(followUpAttachments.length > 0 ? { attachments: followUpAttachments } : {}),
      },
      clientRequestId: `${code ?? task.id}:${gitMetadataRunId}`,
      approvalGates,
    });

    await deps.store.requests.cancel(task.id, now);
    const preservedHierarchyMode: HierarchyMode =
      existingRun.hierarchyMode ??
      (isActiveAgentRunState(existingRun.state)
        ? "legacy"
        : (deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE));
    const launchPayload: QueuedLaunchPayload = {
      hostId: resolvedHostId,
      t3ProjectId: existingRun.t3ProjectId,
      title: builtPrompt.title,
      prompt: builtPrompt.prompt,
      clientRequestId: builtPrompt.clientRequestId,
      workspaceStrategy,
      ...(targetProviderInstanceId ? { providerInstanceId: targetProviderInstanceId } : {}),
      ...(targetModel ? { model: targetModel } : {}),
      ...(targetOptions ? { options: targetOptions } : {}),
      ...(!existingRun.threadId.startsWith("queued:") ? { settleThreadId: existingRun.threadId } : {}),
      ...(existingRun.parentTaskId ? { parentTaskId: existingRun.parentTaskId } : {}),
      hierarchyMode: preservedHierarchyMode,
      actor: input.actor,
    };

    await deps.store.requests.enqueue({
      id: gitMetadataRunId,
      hostId: resolvedHostId,
      taskId: task.id,
      kind: "launch",
      payload: JSON.stringify(launchPayload),
      now,
      launch: {
        id: gitMetadataRunId,
        taskId: task.id,
        hostId: resolvedHostId,
        t3ProjectId: existingRun.t3ProjectId,
        threadId: `queued:${gitMetadataRunId}`,
        state: "queued",
        model: targetModel,
        ...(targetModel && targetProviderInstanceId ? { providerInstanceId: targetProviderInstanceId } : {}),
        modelOptions: targetOptions,
        workspaceStrategy,
        ...(existingRun.parentTaskId ? { parentTaskId: existingRun.parentTaskId } : {}),
        hierarchyMode: preservedHierarchyMode,
        startedBy: input.actor,
        startedAt: now,
        updatedAt: now,
      },
    });

    if (mcpClient) {
      const dispatched = await dispatchQueuedTaskT3Run(deps, task.id, mcpClient);
      const finalRun = dispatched.run ?? (await deps.store.getAgentRunByTaskId(task.id));
      if (!finalRun) {
        throw new Error("Queued run was not persisted");
      }
      return {
        comment,
        ...(switchComment ? { switchComment } : {}),
        run: finalRun,
      };
    }

    const queuedRun = await deps.store.getAgentRunByTaskId(task.id);
    if (!queuedRun) {
      throw new Error("Queued run was not persisted");
    }
    if (deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: queuedRun }).catch(() => undefined);
    }
    return {
      comment,
      ...(switchComment ? { switchComment } : {}),
      run: queuedRun,
    };
  }

  let run = existingRun;
  let switchedTo: string | undefined;
  let switchComment: Comment | undefined;
  let modelSelectionToQueue = input.modelSelection;
  const hasPriorQueuedRequests = await deps.store.requests.hasPending(task.id);

  if (input.modelSelection && mcpClient && !hasPriorQueuedRequests && !existingRun.threadId.startsWith("queued:")) {
    try {
      const selection = input.modelSelection;
      const switched = await switchT3ThreadModel(mcpClient, existingRun.threadId, existingRun, selection);
      modelSelectionToQueue = undefined;
      if (switched) {
        run = (await deps.store.updateAgentRunModel(task.id, { selection, now })) ?? existingRun;
        switchedTo = switched.to;
        switchComment = await deps.storage.addComment(
          {
            taskId: task.id,
            body: buildT3ModelSwitchComment(switched.from, switched.to),
            authorType: "agent",
            author: T3_MODEL_SWITCH_COMMENT_AUTHOR,
          },
          { actor: input.actor },
        );
      }
    } catch (err) {
      if (!isQueueableT3Error(err)) {
        throw err;
      }
      mcpClient = undefined;
    }
  }

  const comment = await deps.storage.addComment(
    {
      taskId: task.id,
      body: input.body,
      authorType: "human",
      ...(input.author ? { author: input.author } : {}),
    },
    { actor: input.actor },
  );

  const [project, attachments] = await Promise.all([
    deps.storage.getProject(task.projectId),
    resolveCommentAttachments(deps.storage, task.id, comment.body),
  ]);
  const taskLabel = taskCode(task, project ?? undefined) ?? `"${task.title}"`;
  const replyPrompt = buildT3CommentPrompt({
    taskLabel,
    author: comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
    body: comment.body,
    attachments,
  });
  const prompt = switchedTo ? `${buildT3ModelSwitchNotice(taskLabel, switchedTo)}\n\n${replyPrompt}` : replyPrompt;
  const requestId = defaultIdGenerator();
  const messagePayload: QueuedMessagePayload = {
    hostId: resolvedHostId,
    prompt,
    clientRequestId: `${comment.id}:${requestId}`,
    ...(modelSelectionToQueue ? { modelSelection: modelSelectionToQueue } : {}),
    actor: input.actor,
    taskLabel,
  };

  await deps.store.requests.enqueue({
    id: requestId,
    hostId: resolvedHostId,
    taskId: task.id,
    kind: "reply",
    payload: JSON.stringify(messagePayload),
    now,
  });

  if (mcpClient) {
    const dispatched = await dispatchQueuedTaskT3Run(deps, task.id, mcpClient);
    const finalSwitchComment = switchComment ?? dispatched.switchComment;
    return {
      comment,
      ...(finalSwitchComment ? { switchComment: finalSwitchComment } : {}),
      run: dispatched.run ?? (await deps.store.getAgentRunByTaskId(task.id)) ?? run,
    };
  }

  const queuedRun = (await deps.store.getAgentRunByTaskId(task.id)) ?? run;
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: queuedRun }).catch(() => undefined);
  }
  return {
    comment,
    ...(switchComment ? { switchComment } : {}),
    run: queuedRun,
  };
}
