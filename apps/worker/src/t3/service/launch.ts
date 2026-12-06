import {
  type AgentRun,
  buildT3LaunchPrompt,
  checkStatusChange,
  DEFAULT_HIERARCHY_MODE,
  defaultIdGenerator,
  loadLaunchPromptAttachments,
  NotFoundError,
  resolveTaskRef,
  type T3ModelSelectionOption,
  type T3RuntimeMode,
  type T3WorkspaceStrategy,
  type Task,
  taskCode,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { loadActiveApprovalGates } from "../approvals";
import { applyProviderAvailability, recordLaunchProviderLimitIfNeeded } from "../provider-availability";
import { reserveWorkQueueLaunch } from "../../work-queue/dispatcher";
import { createActiveT3McpClient, isQueueableT3Error, requireT3ConnectionForQueue } from "./connection";
import {
  makeValidationIssue,
  publishRunChild,
  requireRecordedHostId,
  sameHostId,
  type T3ServiceDeps,
} from "./deps";
import { persistLiveGitMetadata } from "./git-metadata";
import type { QueuedLaunchPayload } from "./queue-payloads";
import { dispatchQueuedTaskT3Run } from "./queued-dispatch";
import { assertRootWorkspaceFree, assertRootWorkspaceFreeOffline } from "./root-workspace";
import { resolveTaskLaunchRunSelection } from "./run-selection";
import {
  assertChildLaunchParallelGate,
  labelTask,
  requireUmbrellaParent,
  syncParentWaitingSubagentState,
} from "./umbrella-parent";

export interface LaunchTaskInT3Options {
  taskRef: string;
  workspaceStrategy?: T3WorkspaceStrategy | undefined;
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  options?: readonly T3ModelSelectionOption[] | undefined;
  level?: string | undefined;
  runtimeMode?: T3RuntimeMode | undefined;
  actor?: string | undefined;
  /**
   * When true (e.g. for `/t3 run` comment commands, #BIT-166), requires an active and reachable
   * T3 host connection before launching or mutating task status instead of queueing offline.
   */
  requireActiveConnection?: boolean | undefined;
  /**
   * The umbrella task whose session starts this task as a child session (#BIT-141), as an ID or
   * ticket code. Its run then waits (`waiting_subagent`) until this task is done.
   */
  parentTaskRef?: string | undefined;
  clientRequestId?: string | undefined;
}

export interface LaunchTaskInT3Result {
  run: AgentRun;
  task: Task;
  code?: string | undefined;
}

/**
 * Starts a T3 thread for a Bitig task after verifying:
 * 1. The task exists and is not waiting for human approval (`pendingApproval`).
 * 2. All tasks in `dependsOn` are finished (`done` or `archived`).
 * 3. The task's Bitig project is mapped to an existing T3 project.
 * 4. A T3 OAuth connection is configured for the mapped host. When the host is offline or its token is expired,
 *    the approved launch is durably queued in D1 (`state: "queued"`) and dispatched once on reconnect (#BIT-161).
 *
 * With `parentTaskRef` (#BIT-141, #BIT-189, #BIT-190), the task starts as a child session of an umbrella task: a
 * dependency on that umbrella task does not block it, the child worktree branches from the umbrella's reported
 * branch/head (`bitig/<child-code>`), the child run is recorded in `agent_run_children`, and the umbrella task's
 * run moves to `waiting_subagent` until all running children of the batch have ended.
 */
export async function launchTaskInT3(
  deps: T3ServiceDeps,
  options: LaunchTaskInT3Options,
): Promise<LaunchTaskInT3Result> {
  const now = deps.now ? deps.now() : Date.now();
  const taskId = await resolveTaskRef(deps.storage, options.taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    throw new NotFoundError("task", taskId);
  }
  if (task.status === "archived") {
    makeValidationIssue("taskId", `Archived task ${task.id} cannot be launched in T3.`);
  }

  const project = await deps.storage.getProject(task.projectId);
  if (!project) {
    throw new NotFoundError("project", task.projectId);
  }

  const parent = options.parentTaskRef ? await requireUmbrellaParent(deps, task, options.parentTaskRef) : undefined;
  const effectiveLaunchMode = parent?.effectiveMode ?? (deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE);
  if (parent && options.workspaceStrategy === "root") {
    makeValidationIssue(
      "workspaceStrategy",
      "Child tasks started from an umbrella session must run in an isolated git worktree (workspaceStrategy: \"worktree\"), never the root checkout.",
    );
  }

  // Enforce pendingApproval and unfinished dependency gates (same rules as an agent moving to in_progress).
  // In legacy mode, a dependency on the umbrella task does not block its child; in explicit mode (#BIT-195),
  // containment and dependsOn are orthogonal so dependsOn always gates launches.
  await checkStatusChange(deps.storage, task.id, "in_progress", "startT3Thread", {
    requireApproval: true,
    ...(parent && effectiveLaunchMode === "legacy"
      ? { dependsOn: (task.dependsOn ?? []).filter((id) => id !== parent.task.id) }
      : {}),
  });

  const code = taskCode(task, project);
  if (parent) {
    await assertChildLaunchParallelGate(deps, parent, task, code, now);
  }

  const mapping = await deps.store.getProjectMapping(task.projectId);
  if (!mapping) {
    makeValidationIssue(
      "projectId",
      `Project "${project.name}" is not mapped to a T3 project. Map it in Settings first.`,
    );
  }

  const connection = await requireT3ConnectionForQueue({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: requireRecordedHostId(mapping.hostId),
  });
  const targetHostId = mapping.hostId ?? connection.id;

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
    if (options.requireActiveConnection || !isQueueableT3Error(err)) {
      throw err;
    }
    mcpClient = undefined;
  }

  const workspaceStrategy: T3WorkspaceStrategy = options.workspaceStrategy ?? "worktree";
  if (workspaceStrategy === "root") {
    if (mcpClient) {
      try {
        await assertRootWorkspaceFree(
          deps,
          mcpClient,
          targetHostId,
          mapping.t3ProjectId,
          now,
          parent?.task.id,
          task.id,
        );
      } catch (err) {
        if (options.requireActiveConnection || !isQueueableT3Error(err)) {
          throw err;
        }
        mcpClient = undefined;
        await assertRootWorkspaceFreeOffline(deps, targetHostId, mapping.t3ProjectId, parent?.task.id, task.id);
      }
    } else {
      await assertRootWorkspaceFreeOffline(deps, targetHostId, mapping.t3ProjectId, parent?.task.id, task.id);
    }
  }

  const fallbackParentId =
    !parent && task.parentId && task.parentId !== task.id ? task.parentId : undefined;
  const umbrellaTaskId = parent?.task.id ?? fallbackParentId;
  const [comments, childProfile, fallbackParentTask, promptAttachments, approvalGates] = await Promise.all([
    deps.storage.getComments(task.id),
    parent ? deps.store.getTaskRunProfile(task.id) : Promise.resolve(undefined),
    fallbackParentId ? deps.storage.getTask(fallbackParentId) : Promise.resolve(null),
    loadLaunchPromptAttachments(deps.storage, {
      taskId: task.id,
      ...(umbrellaTaskId ? { umbrellaTaskId } : {}),
    }),
    loadActiveApprovalGates(deps, task),
  ]);
  const umbrellaTaskCode = parent
    ? parent.label
    : fallbackParentTask
      ? (taskCode(fallbackParentTask, project) ?? (await labelTask(deps.storage, fallbackParentTask)))
      : undefined;
  // Checked before a work queue slot is reserved, so a launch no provider can take holds no slot.
  const catalogClient = mcpClient;
  const resolvedSelection = await applyProviderAvailability(deps.store, {
    hostId: targetHostId,
    projectId: task.projectId,
    resolved: await resolveTaskLaunchRunSelection(deps, {
      taskId: task.id,
      projectId: task.projectId,
      hostId: targetHostId,
      providerInstanceId: options.providerInstanceId,
      model: options.model,
      options: options.options,
      level: options.level,
      now,
    }),
    now,
    loadCatalog: catalogClient ? () => catalogClient.listModelCapabilities() : undefined,
  });
  const queueReservation = await reserveWorkQueueLaunch(deps, task.id);
  if (queueReservation?.existing) {
    return { run: queueReservation.existing, task, ...(code ? { code } : {}) };
  }
  const childCode = code ?? task.id;
  const childBranch = parent || queueReservation ? `bitig/${childCode}` : undefined;
  const childBaseRef = parent ? (parent.run.branch ?? parent.run.headSha) : undefined;
  const gitMetadataRunId = queueReservation?.runId ?? defaultIdGenerator();
  const builtPrompt = buildT3LaunchPrompt({
    gitMetadataRunId,
    task,
    ...(code ? { taskCode: code } : {}),
    projectName: project.name,
    comments,
    ...(promptAttachments.taskAttachments.length > 0
      ? { attachments: promptAttachments.taskAttachments }
      : {}),
    ...(promptAttachments.umbrellaAttachments.length > 0
      ? { umbrellaAttachments: promptAttachments.umbrellaAttachments }
      : {}),
    ...(parent ? { parentTaskCode: parent.label } : {}),
    ...(umbrellaTaskCode ? { umbrellaTaskCode } : {}),
    ...(childBranch ? { childBranch } : {}),
    ...(childProfile?.touches ? { declaredTouches: childProfile.touches } : {}),
    approvalGates,
  });

  const actor = (options.actor?.trim() ?? "") || "t3";
  const selProvider = resolvedSelection.selection?.providerInstanceId.trim();
  const resolvedProviderInstanceId =
    selProvider && selProvider.length > 0 ? selProvider : undefined;
  const selModel = resolvedSelection.selection?.model.trim();
  const resolvedModel = selModel && selModel.length > 0 ? selModel : undefined;
  const resolvedOptions =
    resolvedSelection.selection?.options && resolvedSelection.selection.options.length > 0
      ? [...resolvedSelection.selection.options]
      : undefined;
  const resolvedModelSource = resolvedSelection.source;
  const resolvedLevelKey = resolvedSelection.levelKey;
  const resolvedSkippedReason = resolvedSelection.skippedReason;

  if (options.requireActiveConnection && mcpClient) {
    const existingRun = await deps.store.getAgentRunByTaskId(task.id);
    if (existingRun && !existingRun.threadId.startsWith("queued:")) {
      if (sameHostId(existingRun.hostId, targetHostId)) {
        await mcpClient.settleThread(existingRun.threadId);
      } else if (existingRun.hostId) {
        const priorHostClient = await createActiveT3McpClient({
          store: deps.store,
          encryptionKey: deps.encryptionKey,
          hostId: existingRun.hostId,
          fetchFn: deps.fetchFn,
          now,
        }).catch(() => undefined);
        if (priorHostClient) {
          await priorHostClient.settleThread(existingRun.threadId).catch(() => undefined);
        }
      }
    }

    let launched: Awaited<ReturnType<T3McpClient["launchThread"]>>;
    try {
      launched = await mcpClient.launchThread({
        projectId: mapping.t3ProjectId,
        title: builtPrompt.title,
        prompt: builtPrompt.prompt,
        clientRequestId: queueReservation?.clientRequestId ?? options.clientRequestId ?? (existingRun
          ? `${builtPrompt.clientRequestId}:${gitMetadataRunId}`
          : builtPrompt.clientRequestId),
        workspaceStrategy,
        ...(childBaseRef ? { baseRef: childBaseRef } : {}),
        ...(childBranch ? { branch: childBranch } : {}),
        ...(parent ? { startFromOrigin: false } : {}),
        providerInstanceId: resolvedProviderInstanceId,
        model: resolvedModel,
        options: resolvedOptions,
        runtimeMode: options.runtimeMode,
      });
    } catch (err) {
      await recordLaunchProviderLimitIfNeeded(deps.store, {
        hostId: targetHostId,
        providerInstanceId: resolvedProviderInstanceId,
        model: resolvedModel,
        error: err,
        now,
      });
      throw err;
    }

    const updatedTask =
      task.status === "in_progress"
        ? task
        : await deps.storage.updateTask(
            task.id,
            { status: "in_progress" },
            { actor },
          );

    const savedRun = await deps.store.saveAgentRun({
      id: gitMetadataRunId,
      taskId: task.id,
      hostId: targetHostId,
      t3ProjectId: mapping.t3ProjectId,
      threadId: launched.threadId,
      link: launched.link,
      state: "working",
      model: resolvedModel,
      ...(resolvedModel && resolvedProviderInstanceId
        ? { providerInstanceId: resolvedProviderInstanceId }
        : {}),
      ...(resolvedOptions ? { modelOptions: resolvedOptions } : {}),
      modelSource: resolvedModelSource,
      ...(resolvedLevelKey ? { levelKey: resolvedLevelKey } : {}),
      ...(resolvedSkippedReason ? { skippedReason: resolvedSkippedReason } : {}),
      workspaceStrategy,
      ...(parent ? { parentTaskId: parent.task.id } : {}),
      hierarchyMode: effectiveLaunchMode,
      startedBy: actor,
      startedAt: now,
      updatedAt: now,
    });
    const finalRun = await persistLiveGitMetadata(deps, savedRun, launched.gitMetadata, now);
    if (deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: finalRun }).catch(() => undefined);
    }
    return {
      run: finalRun,
      task: updatedTask,
      ...(code ? { code } : {}),
    };
  }

  const existingRunForLaunch = await deps.store.getAgentRunByTaskId(task.id);
  const updatedTask =
    task.status === "in_progress"
      ? task
      : await deps.storage.updateTask(
          task.id,
          { status: "in_progress" },
          { actor },
        );

  const launchPayload: QueuedLaunchPayload = {
    hostId: targetHostId,
    t3ProjectId: mapping.t3ProjectId,
    title: builtPrompt.title,
    prompt: builtPrompt.prompt,
    clientRequestId: queueReservation?.clientRequestId ?? options.clientRequestId ?? (existingRunForLaunch
      ? `${builtPrompt.clientRequestId}:${gitMetadataRunId}`
      : builtPrompt.clientRequestId),
    workspaceStrategy,
    ...(existingRunForLaunch && !existingRunForLaunch.threadId.startsWith("queued:") && !queueReservation
      ? { settleThreadId: existingRunForLaunch.threadId }
      : {}),
    ...(childBaseRef ? { baseRef: childBaseRef } : {}),
    ...(childBranch ? { branch: childBranch } : {}),
    ...(parent ? { startFromOrigin: false } : {}),
    ...(resolvedProviderInstanceId ? { providerInstanceId: resolvedProviderInstanceId } : {}),
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(resolvedOptions ? { options: resolvedOptions } : {}),
    modelSource: resolvedModelSource,
    ...(resolvedLevelKey ? { levelKey: resolvedLevelKey } : {}),
    ...(resolvedSkippedReason ? { skippedReason: resolvedSkippedReason } : {}),
    ...(options.providerInstanceId ? { explicitProviderInstanceId: options.providerInstanceId } : {}),
    ...(options.model ? { explicitModel: options.model } : {}),
    ...(options.options ? { explicitOptions: options.options } : {}),
    ...(options.level ? { explicitLevel: options.level } : {}),
    ...(options.runtimeMode ? { runtimeMode: options.runtimeMode } : {}),
    ...(parent
      ? {
          parentTaskId: parent.task.id,
          childLabel: code ?? task.id,
          childTitle: task.title,
        }
      : {}),
    hierarchyMode: effectiveLaunchMode,
    actor,
  };

  await deps.store.requests.enqueue({
    id: gitMetadataRunId,
    hostId: targetHostId,
    taskId: task.id,
    kind: "launch",
    payload: JSON.stringify(launchPayload),
    now,
    launch: {
      id: gitMetadataRunId,
      taskId: task.id,
      hostId: targetHostId,
      t3ProjectId: mapping.t3ProjectId,
      threadId: `queued:${gitMetadataRunId}`,
      state: "queued",
      model: resolvedModel,
      ...(resolvedModel && resolvedProviderInstanceId ? { providerInstanceId: resolvedProviderInstanceId } : {}),
      ...(resolvedOptions ? { modelOptions: resolvedOptions } : {}),
      modelSource: resolvedModelSource,
      ...(resolvedLevelKey ? { levelKey: resolvedLevelKey } : {}),
      ...(resolvedSkippedReason ? { skippedReason: resolvedSkippedReason } : {}),
      workspaceStrategy,
      ...(parent ? { parentTaskId: parent.task.id } : {}),
      hierarchyMode: effectiveLaunchMode,
      startedBy: actor,
      startedAt: now,
      updatedAt: now,
    },
  });

  if (parent) {
    const addedChild = await deps.store.addAgentRunChild({
      parentTaskId: parent.task.id,
      childTaskId: task.id,
      state: "running",
      ...(childBranch ? { branch: childBranch } : {}),
      startedAt: now,
    });
    if (!mcpClient) {
      await publishRunChild(deps, addedChild);
    }
  }

  if (mcpClient) {
    const dispatched = await dispatchQueuedTaskT3Run(deps, task.id, mcpClient);
    const finalRun = dispatched.run ?? (await deps.store.getAgentRunByTaskId(task.id));
    if (!finalRun) {
      throw new Error("Queued run was not persisted");
    }
    if (!dispatched.dispatched && parent) {
      await syncParentWaitingSubagentState(deps, parent.task.id, now);
    }
    return {
      run: finalRun,
      task: updatedTask,
      ...(code ? { code } : {}),
    };
  }

  const queuedRun = await deps.store.getAgentRunByTaskId(task.id);
  if (!queuedRun) {
    throw new Error("Queued run was not persisted");
  }
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: queuedRun }).catch(() => undefined);
  }
  if (parent) {
    await syncParentWaitingSubagentState(deps, parent.task.id, now);
  }

  return {
    run: queuedRun,
    task: updatedTask,
    ...(code ? { code } : {}),
  };
}

/** Alias for `launchTaskInT3` used by REST and MCP launch paths (#BIT-186). */
export const startT3Thread = launchTaskInT3;
