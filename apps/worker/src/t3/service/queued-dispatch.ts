import type { T3McpClient } from "../client";
import {
  type AgentRun,
  type AgentRunChild,
  buildT3ModelSwitchComment,
  buildT3ModelSwitchNotice,
  buildT3SubagentStartedComment,
  type Comment,
  DEFAULT_HIERARCHY_MODE,
  defaultIdGenerator,
  type ResolvedRunSelection,
} from "@bitig/core";
import { checkWorkQueueLaunch, WorkQueueHeldError } from "../../work-queue/dispatcher";
import {
  applyProviderAvailability,
  ProvidersUnavailableError,
  recordLaunchProviderLimitIfNeeded,
} from "../provider-availability";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-forward";
import { isQueueableT3Error, resolveActiveT3ConnectionAndClient } from "./connection";
import { publishRunChild, type T3ServiceDeps } from "./deps";
import { persistLiveGitMetadata } from "./git-metadata";
import { switchT3ThreadModel, T3_MODEL_SWITCH_COMMENT_AUTHOR } from "./model-switch";
import { resolveOriginatingTaskHostId } from "./originating-host";
import type { QueuedLaunchPayload, QueuedMessagePayload } from "./queue-payloads";
import { assertRootWorkspaceFree } from "./root-workspace";
import { resolveTaskLaunchRunSelection } from "./run-selection";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

/**
 * Single-flight dispatcher for a task's queued T3 launch/reply requests (#BIT-161).
 * Claims one request at a time with a lease and token fencing in D1, preserves the original
 * `clientRequestId` across retries, and keeps the request queued when the T3 host is unreachable
 * or its OAuth token is expired.
 */
export async function dispatchQueuedTaskT3Run(
  deps: T3ServiceDeps,
  taskId: string,
  existingMcpClient?: T3McpClient,
): Promise<{
  run: AgentRun | null;
  dispatched: boolean;
  switchComment?: Comment | undefined;
}> {
  const now = deps.now ? deps.now() : Date.now();
  // Only launches wait on the work queue (checked per request below). Messages such as a person's
  // comment are always delivered, so a held or failed queue entry cannot swallow them.
  const initialHostId = await resolveOriginatingTaskHostId(deps, taskId);
  const clientByHostKey = new Map<string, T3McpClient>();
  if (existingMcpClient) {
    clientByHostKey.set(initialHostId ?? "", existingMcpClient);
  } else {
    try {
      const resolved = await resolveActiveT3ConnectionAndClient({
        store: deps.store,
        encryptionKey: deps.encryptionKey,
        hostId: initialHostId,
        fetchFn: deps.fetchFn,
        now,
      });
      clientByHostKey.set(initialHostId ?? "", resolved.client);
      clientByHostKey.set(resolved.connection.id, resolved.client);
    } catch (err) {
      if (isQueueableT3Error(err)) {
        return {
          run: (await deps.store.getAgentRunByTaskId(taskId)) ?? null,
          dispatched: false,
        };
      }
      throw err;
    }
  }

  let dispatched = false;
  let lastSwitchComment: Comment | undefined;

  for (;;) {
    const stepNow = deps.now ? deps.now() : Date.now();
    const claimed = await deps.store.requests.claim(taskId, defaultIdGenerator(), stepNow);
    if (!claimed) {
      break;
    }

    const requestHostId = claimed.host_id ?? initialHostId;
    const hostKey = requestHostId ?? "";

    try {
      let mcpClient = clientByHostKey.get(hostKey);
      if (!mcpClient) {
        const resolved = await resolveActiveT3ConnectionAndClient({
          store: deps.store,
          encryptionKey: deps.encryptionKey,
          hostId: requestHostId,
          fetchFn: deps.fetchFn,
          now: stepNow,
        });
        mcpClient = resolved.client;
        clientByHostKey.set(hostKey, mcpClient);
        clientByHostKey.set(resolved.connection.id, mcpClient);
      }

      if (claimed.kind === "launch") {
        const payload = JSON.parse(claimed.payload) as QueuedLaunchPayload;
        try {
          await checkWorkQueueLaunch(deps, taskId);
        } catch (error) {
          if (!(error instanceof WorkQueueHeldError)) throw error;
          await deps.store.requests.finish(claimed, "queued", stepNow);
          break;
        }
        const launchHostId = payload.hostId ?? requestHostId;
        if (payload.workspaceStrategy === "root") {
          await assertRootWorkspaceFree(
            deps,
            mcpClient,
            launchHostId,
            payload.t3ProjectId,
            stepNow,
            payload.parentTaskId,
            taskId,
          );
        }

        let resolvedProviderInstanceId = payload.providerInstanceId;
        let resolvedModel = payload.model;
        let resolvedOptions = payload.options;
        let resolvedModelSource = payload.modelSource;
        let resolvedLevelKey = payload.levelKey;
        let resolvedSkippedReason = payload.skippedReason;

        const launchTask = await deps.storage.getTask(taskId);
        if (launchTask) {
          let resolvedSelection: ResolvedRunSelection;
          if (payload.settleThreadId) {
            // A replacement launch keeps the selection it was queued with, but still skips a provider
            // that reached its limit since then.
            resolvedSelection = {
              ...(payload.model && payload.providerInstanceId
                ? {
                    selection: {
                      providerInstanceId: payload.providerInstanceId,
                      model: payload.model,
                      ...(payload.options ? { options: [...payload.options] } : {}),
                    },
                  }
                : {}),
              source: payload.modelSource ?? (payload.model ? "explicit" : "default"),
              ...(payload.levelKey ? { levelKey: payload.levelKey } : {}),
              skipped: [],
              ...(payload.skippedReason ? { skippedReason: payload.skippedReason } : {}),
            };
          } else {
            const hasExplicitInPayload =
              payload.explicitModel !== undefined ||
              payload.modelSource === "explicit" ||
              (payload.modelSource === undefined && payload.model !== undefined);
            resolvedSelection = await resolveTaskLaunchRunSelection(deps, {
              taskId,
              projectId: launchTask.projectId,
              hostId: launchHostId,
              providerInstanceId: hasExplicitInPayload
                ? (payload.explicitProviderInstanceId ?? payload.providerInstanceId)
                : undefined,
              model: hasExplicitInPayload ? (payload.explicitModel ?? payload.model) : undefined,
              options: hasExplicitInPayload ? (payload.explicitOptions ?? payload.options) : undefined,
              level: payload.explicitLevel,
              now: stepNow,
            });
          }
          const deliveryClient = mcpClient;
          try {
            resolvedSelection = await applyProviderAvailability(deps.store, {
              hostId: launchHostId,
              projectId: launchTask.projectId,
              resolved: resolvedSelection,
              now: stepNow,
              loadCatalog: () => deliveryClient.listModelCapabilities(),
            });
          } catch (error) {
            if (!(error instanceof ProvidersUnavailableError)) throw error;
            // Every provider at the run's level is at its limit: the launch stays queued for a later drain.
            await deps.store.requests.finish(claimed, "queued", stepNow);
            break;
          }
          const selProvider = resolvedSelection.selection?.providerInstanceId.trim();
          resolvedProviderInstanceId =
            selProvider && selProvider.length > 0 ? selProvider : undefined;
          const selModel = resolvedSelection.selection?.model.trim();
          resolvedModel = selModel && selModel.length > 0 ? selModel : undefined;
          resolvedOptions =
            resolvedSelection.selection?.options && resolvedSelection.selection.options.length > 0
              ? [...resolvedSelection.selection.options]
              : undefined;
          resolvedModelSource = resolvedSelection.source;
          resolvedLevelKey = resolvedSelection.levelKey;
          resolvedSkippedReason = resolvedSelection.skippedReason;
        }

        const claimToken = claimed.claim_token;
        if (!claimToken || !(await deps.store.requests.markAttempted(claimed.id, claimToken))) {
          break;
        }

        if (payload.settleThreadId && !payload.settleThreadId.startsWith("queued:")) {
          await mcpClient.settleThread(payload.settleThreadId);
        }

        let launched: Awaited<ReturnType<T3McpClient["launchThread"]>>;
        try {
          launched = await mcpClient.launchThread({
            projectId: payload.t3ProjectId,
            title: payload.title,
            prompt: payload.prompt,
            clientRequestId: payload.clientRequestId,
            workspaceStrategy: payload.workspaceStrategy,
            ...(payload.baseRef ? { baseRef: payload.baseRef } : {}),
            ...(payload.branch ? { branch: payload.branch } : {}),
            ...(payload.startFromOrigin !== undefined ? { startFromOrigin: payload.startFromOrigin } : {}),
            providerInstanceId: resolvedProviderInstanceId,
            model: resolvedModel,
            options: resolvedOptions,
            runtimeMode: payload.runtimeMode,
          });
        } catch (err) {
          await recordLaunchProviderLimitIfNeeded(deps.store, {
            hostId: launchHostId,
            providerInstanceId: resolvedProviderInstanceId,
            model: resolvedModel,
            error: err,
            now: stepNow,
          });
          throw err;
        }

        const savedRun = await deps.store.saveAgentRun({
          id: claimed.id,
          taskId,
          ...(launchHostId ? { hostId: launchHostId } : {}),
          t3ProjectId: payload.t3ProjectId,
          threadId: launched.threadId,
          link: launched.link,
          state: "working",
          model: resolvedModel,
          ...(resolvedModel && resolvedProviderInstanceId
            ? { providerInstanceId: resolvedProviderInstanceId }
            : {}),
          ...(resolvedOptions ? { modelOptions: resolvedOptions } : {}),
          ...(resolvedModelSource ? { modelSource: resolvedModelSource } : {}),
          ...(resolvedLevelKey ? { levelKey: resolvedLevelKey } : {}),
          ...(resolvedSkippedReason ? { skippedReason: resolvedSkippedReason } : {}),
          workspaceStrategy: payload.workspaceStrategy,
          ...(payload.parentTaskId ? { parentTaskId: payload.parentTaskId } : {}),
          hierarchyMode: payload.hierarchyMode ?? deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
          startedBy: payload.actor,
          startedAt: stepNow,
          updatedAt: stepNow,
        });
        await persistLiveGitMetadata(deps, savedRun, launched.gitMetadata, stepNow);
        await deps.store.requests.finish(claimed, "delivered", stepNow);
        dispatched = true;

        const currentRun = (await deps.store.getAgentRunByTaskId(taskId)) ?? savedRun;
        if (deps.publishRealtime) {
          await deps.publishRealtime({ type: "agent_run.updated", run: currentRun }).catch(() => undefined);
        }

        if (payload.parentTaskId) {
          const childBranch = currentRun.branch ?? payload.branch;
          const existingChildRecord = await deps.store.getAgentRunChild(payload.parentTaskId, taskId);
          let updatedChildRecord: AgentRunChild | undefined;
          if (existingChildRecord?.state !== "running") {
            updatedChildRecord = await deps.store.addAgentRunChild({
              parentTaskId: payload.parentTaskId,
              childTaskId: taskId,
              state: "running",
              ...(childBranch ? { branch: childBranch } : {}),
              ...(currentRun.headSha ? { headSha: currentRun.headSha } : {}),
              startedAt: stepNow,
            });
          } else if (childBranch || currentRun.headSha) {
            updatedChildRecord = await deps.store.updateAgentRunChild(payload.parentTaskId, taskId, {
              ...(childBranch ? { branch: childBranch } : {}),
              ...(currentRun.headSha ? { headSha: currentRun.headSha } : {}),
              now: stepNow,
            });
          }
          await publishRunChild(deps, updatedChildRecord);
          await syncParentWaitingSubagentState(deps, payload.parentTaskId, stepNow);
          await deps.storage.addComment(
            {
              taskId: payload.parentTaskId,
              body: buildT3SubagentStartedComment({
                childLabel: payload.childLabel ?? taskId,
                childTitle: payload.childTitle ?? payload.title,
                link: currentRun.link,
              }),
              authorType: "agent",
              author: T3_BITIG_COMMENT_AUTHOR,
            },
            { actor: payload.actor },
          );
        }
      } else {
        const payload = JSON.parse(claimed.payload) as QueuedMessagePayload;
        const currentRun = await deps.store.getAgentRunByTaskId(taskId);
        if (!currentRun || currentRun.threadId.startsWith("queued:")) {
          await deps.store.requests.finish(claimed, "queued", stepNow);
          break;
        }

        let switchedTo: string | undefined;
        if (payload.modelSelection) {
          const switched = await switchT3ThreadModel(
            mcpClient,
            currentRun.threadId,
            currentRun,
            payload.modelSelection,
          );
          if (switched) {
            await deps.store.updateAgentRunModel(taskId, {
              selection: payload.modelSelection,
              now: stepNow,
            });
            switchedTo = switched.to;
            lastSwitchComment = await deps.storage.addComment(
              {
                taskId,
                body: buildT3ModelSwitchComment(switched.from, switched.to),
                authorType: "agent",
                author: T3_MODEL_SWITCH_COMMENT_AUTHOR,
              },
              { actor: payload.actor ?? T3_MODEL_SWITCH_COMMENT_AUTHOR },
            );
          }
        }

        const claimToken = claimed.claim_token;
        if (!claimToken || !(await deps.store.requests.markAttempted(claimed.id, claimToken))) {
          break;
        }

        const prompt =
          switchedTo && payload.taskLabel
            ? `${buildT3ModelSwitchNotice(payload.taskLabel, switchedTo)}\n\n${payload.prompt}`
            : payload.prompt;

        await mcpClient.sendThreadMessage({
          threadId: currentRun.threadId,
          prompt,
          clientRequestId: payload.clientRequestId,
        });

        await deps.store.requests.finish(claimed, "delivered", stepNow);
        dispatched = true;

        const updatedRun = await deps.store.getAgentRunByTaskId(taskId);
        if (updatedRun && deps.publishRealtime) {
          await deps.publishRealtime({ type: "agent_run.updated", run: updatedRun }).catch(() => undefined);
        }
      }
    } catch (err) {
      if (isQueueableT3Error(err)) {
        await deps.store.requests.finish(claimed, "queued", stepNow);
        const queuedRun = await deps.store.getAgentRunByTaskId(taskId);
        if (queuedRun && deps.publishRealtime) {
          await deps.publishRealtime({ type: "agent_run.updated", run: queuedRun }).catch(() => undefined);
        }
        return {
          run: queuedRun ?? null,
          dispatched,
          ...(lastSwitchComment ? { switchComment: lastSwitchComment } : {}),
        };
      }
      await deps.store.requests.finish(claimed, "failed", stepNow);
      const failedRun = await deps.store.getAgentRunByTaskId(taskId);
      if (failedRun && deps.publishRealtime) {
        await deps.publishRealtime({ type: "agent_run.updated", run: failedRun }).catch(() => undefined);
      }
      throw err;
    }
  }

  return {
    run: (await deps.store.getAgentRunByTaskId(taskId)) ?? null,
    dispatched,
    ...(lastSwitchComment ? { switchComment: lastSwitchComment } : {}),
  };
}

/**
 * Drains all queued task runs/replies for the organisation when their T3 host is reachable (#BIT-161).
 */
export async function drainAllQueuedT3Runs(
  deps: T3ServiceDeps,
  existingMcpClient?: T3McpClient,
): Promise<void> {
  const pendingTaskIds = await deps.store.requests.listPendingTaskIds();
  if (pendingTaskIds.length === 0) {
    return;
  }
  for (const taskId of pendingTaskIds) {
    try {
      await dispatchQueuedTaskT3Run(deps, taskId, existingMcpClient);
    } catch {
      // Non-fatal during background/batch drain; individual task errors surface on direct actions.
    }
  }
}
