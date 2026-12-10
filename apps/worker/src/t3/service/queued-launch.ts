import {
  type AgentRun,
  type AgentRunChild,
  buildT3SubagentStartedComment,
  DEFAULT_HIERARCHY_MODE,
  type ResolvedRunSelection,
} from "@bitig/core";
import { checkWorkQueueLaunch, WorkQueueHeldError } from "../../work-queue/dispatcher";
import { applyProviderAvailability, ProvidersUnavailableError } from "../provider-availability";
import { omitFalsy } from "../records";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { publishRun, publishRunChild, type T3ServiceDeps } from "./deps";
import { persistLiveGitMetadata } from "./git-metadata";
import { launchThreadOrRecordLimit } from "./launch-now";
import { isQueuedThreadId, type QueuedLaunchPayload } from "./queue-payloads";
import { findTaskRunRole } from "./run-role";
import { finishDelivered, markAttempted, type QueuedDelivery } from "./queued-delivery";
import { assertRootWorkspaceFree } from "./root-workspace";
import {
  type LaunchSelection,
  launchSelectionColumns,
  resolveTaskLaunchRunSelection,
  toLaunchSelection,
} from "./run-selection";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

/** The selection a replacement launch was queued with. */
function queuedRunSelection(payload: QueuedLaunchPayload): ResolvedRunSelection {
  const { providerInstanceId, model, options, levelKey, skippedReason } = payload;
  return {
    ...(model && providerInstanceId
      ? { selection: { providerInstanceId, model, ...(options ? { options: [...options] } : {}) } }
      : {}),
    source: payload.modelSource ?? (model ? "explicit" : "default"),
    ...omitFalsy({ levelKey, skippedReason }),
    skipped: [],
  };
}

/** The model a person chose for the launch; older payloads only stored the resolved one. */
function explicitModelChoice(payload: QueuedLaunchPayload) {
  const isExplicit =
    payload.explicitModel !== undefined ||
    payload.modelSource === "explicit" ||
    (payload.modelSource === undefined && payload.model !== undefined);
  if (!isExplicit) return {};
  return {
    providerInstanceId: payload.explicitProviderInstanceId ?? payload.providerInstanceId,
    model: payload.explicitModel ?? payload.model,
    options: payload.explicitOptions ?? payload.options,
  };
}

/**
 * Resolves the model again at delivery time. A replacement launch keeps the selection it was queued
 * with, but still skips a provider that reached its limit since then.
 */
async function resolveDeliverySelection(
  deps: T3ServiceDeps,
  payload: QueuedLaunchPayload,
  { claimed, mcpClient, hostId, now }: QueuedDelivery,
): Promise<LaunchSelection> {
  const task = await deps.storage.getTask(claimed.task_id);
  if (!task) return payload;
  const { projectId } = task;
  const role = await findTaskRunRole(deps, task, now);
  const resolved = payload.settleThreadId
    ? queuedRunSelection(payload)
    : await resolveTaskLaunchRunSelection(deps, {
        taskId: task.id,
        projectId,
        hostId,
        ...explicitModelChoice(payload),
        level: payload.explicitLevel,
        roleDefaultLevel: role?.defaultRunProfile,
        now,
      });
  return toLaunchSelection(
    await applyProviderAvailability(deps.store, {
      hostId,
      projectId,
      resolved,
      now,
      loadCatalog: () => mcpClient.listModelCapabilities(),
    }),
  );
}

/** Runs the checks of a queued launch, or resolves `undefined` when it has to stay queued for a later drain. */
async function prepareDelivery(
  deps: T3ServiceDeps,
  payload: QueuedLaunchPayload,
  delivery: QueuedDelivery,
): Promise<LaunchSelection | undefined> {
  const { claimed, mcpClient, hostId, now } = delivery;
  const { t3ProjectId, parentTaskId } = payload;
  try {
    await checkWorkQueueLaunch(deps, claimed.task_id);
    if (payload.workspaceStrategy === "root") {
      const ignoredTaskIds = [parentTaskId, claimed.task_id];
      await assertRootWorkspaceFree(deps, mcpClient, { hostId, t3ProjectId, ignoredTaskIds }, now);
    }
    return await resolveDeliverySelection(deps, payload, delivery);
  } catch (error) {
    // The work queue holds the launch, or every provider at the run's level is at its limit.
    if (!(error instanceof WorkQueueHeldError || error instanceof ProvidersUnavailableError)) throw error;
    return undefined;
  }
}

function queuedRoleFields({ roleId, roleTemplateVersion, roleForkedFromVersion }: QueuedLaunchPayload) {
  return roleId ? { roleId, roleTemplateVersion, roleForkedFromVersion } : {};
}

async function startQueuedThread(
  deps: T3ServiceDeps,
  payload: QueuedLaunchPayload,
  selection: LaunchSelection,
  { claimed, mcpClient, hostId, now }: QueuedDelivery,
): Promise<AgentRun> {
  const { workspaceStrategy, parentTaskId, t3ProjectId } = payload;
  if (payload.settleThreadId && !isQueuedThreadId(payload.settleThreadId)) {
    await mcpClient.settleThread(payload.settleThreadId);
  }
  const launched = await launchThreadOrRecordLimit(
    deps,
    mcpClient,
    {
      projectId: t3ProjectId,
      title: payload.title,
      prompt: payload.prompt,
      clientRequestId: payload.clientRequestId,
      workspaceStrategy,
      baseRef: payload.baseRef,
      branch: payload.branch,
      startFromOrigin: payload.startFromOrigin,
      providerInstanceId: selection.providerInstanceId,
      model: selection.model,
      options: selection.options,
      runtimeMode: payload.runtimeMode,
    },
    { hostId, now },
  );
  const savedRun = await deps.store.saveAgentRun({
    id: claimed.id,
    taskId: claimed.task_id,
    hostId,
    t3ProjectId,
    threadId: launched.threadId,
    link: launched.link,
    state: "working",
    ...launchSelectionColumns(selection),
    workspaceStrategy,
    parentTaskId,
    hierarchyMode: payload.hierarchyMode ?? deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
    ...queuedRoleFields(payload),
    startedBy: payload.actor,
    startedAt: now,
    updatedAt: now,
  });
  await persistLiveGitMetadata(deps, savedRun, launched.gitMetadata, now);
  return savedRun;
}

/** Marks the child as running under its umbrella task. A running row only gets the new branch and commit. */
async function saveStartedChild(
  deps: T3ServiceDeps,
  parentTaskId: string,
  run: AgentRun,
  started: { readonly branch: string | undefined; readonly now: number },
): Promise<AgentRunChild | undefined> {
  const git = omitFalsy({ branch: started.branch, headSha: run.headSha });
  const existing = await deps.store.getAgentRunChild(parentTaskId, run.taskId);
  if (existing?.state !== "running") {
    return deps.store.addAgentRunChild({
      parentTaskId,
      childTaskId: run.taskId,
      state: "running",
      ...git,
      startedAt: started.now,
    });
  }
  if (Object.keys(git).length === 0) return undefined;
  return deps.store.updateAgentRunChild(parentTaskId, run.taskId, { ...git, now: started.now });
}

async function announceStartedChild(
  deps: T3ServiceDeps,
  payload: QueuedLaunchPayload,
  run: AgentRun,
  now: number,
): Promise<void> {
  const { parentTaskId } = payload;
  if (!parentTaskId) return;
  const branch = run.branch ?? payload.branch;
  await publishRunChild(deps, await saveStartedChild(deps, parentTaskId, run, { branch, now }));
  await syncParentWaitingSubagentState(deps, parentTaskId, now);
  await (deps.automaticStorage ?? deps.storage).addComment(
    {
      taskId: parentTaskId,
      body: buildT3SubagentStartedComment({
        childLabel: payload.childLabel ?? run.taskId,
        childTitle: payload.childTitle ?? payload.title,
        link: run.link,
      }),
      authorType: "agent",
      author: T3_BITIG_COMMENT_AUTHOR,
    },
    { actor: payload.actor },
  );
}

/** Launches the thread of a queued request. Resolves `false` when the drain of this task has to stop. */
export async function deliverQueuedLaunch(deps: T3ServiceDeps, request: QueuedDelivery): Promise<boolean> {
  const { claimed, now } = request;
  const payload = JSON.parse(claimed.payload) as QueuedLaunchPayload;
  const delivery = { ...request, hostId: payload.hostId ?? request.hostId };
  const selection = await prepareDelivery(deps, payload, delivery);
  if (!selection) {
    await deps.store.requests.finish(claimed, "queued", now);
    return false;
  }
  if (!(await markAttempted(deps, delivery))) return false;

  const savedRun = await startQueuedThread(deps, payload, selection, delivery);
  await finishDelivered(deps, delivery);
  const run = (await deps.store.getAgentRunByTaskId(claimed.task_id)) ?? savedRun;
  await publishRun(deps, run);
  await announceStartedChild(deps, payload, run, now);
  return true;
}
