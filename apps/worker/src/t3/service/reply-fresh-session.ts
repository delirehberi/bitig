import {
  type AgentRun,
  buildT3LaunchPrompt,
  type BuiltT3LaunchPrompt,
  type Comment,
  DEFAULT_HIERARCHY_MODE,
  defaultIdGenerator,
  type HierarchyMode,
  isActiveAgentRunState,
  type T3GitMetadata,
  taskCode,
} from "@bitig/core";
import { labelTask } from "./umbrella-parent";
import { type LaunchSelection, launchSelectionColumns } from "./run-selection";
import {
  addReplyComment,
  type ReplyTarget,
  type ReplyToTaskT3RunInput,
  type ReplyToTaskT3RunResult,
} from "./reply-target";
import { deliverQueuedRequests, requirePersistedRun } from "./queued-dispatch";
import { isQueuedThreadId, type QueuedLaunchPayload, queuedThreadId } from "./queue-payloads";
import { loadRoleProjectBrief, requireTaskRunRole, roleApprovalGates, runRoleFields, withRolePrompt } from "./run-role";
import type { RunRole } from "../../org-roles";
import { loadPromptContext } from "./prompt-context";
import { addModelSwitchComment, describeModelSwitch } from "./model-switch";
import type { T3ServiceDeps } from "./deps";
import { ifT3Reachable } from "./connection";
import { resolveCommentAttachments } from "./comment-prompt";
import { DEFAULT_COMMENT_AUTHOR_LABEL } from "./comment-author";
import { requireIdleT3ThreadState } from "../runtime";
import { omitFalsy, omitUndefined } from "../records";
import type { T3McpClient } from "../client/client";
import { latestCheckpoint } from "./child-batch";
import { resolveExistingWorktree } from "./launch-checkout";

interface FreshSessionModel {
  readonly mcpClient: T3McpClient | undefined;
  readonly selection: LaunchSelection;
  readonly switchComment?: Comment | undefined;
}

function priorGitMetadata(run: AgentRun): T3GitMetadata | undefined {
  const metadata = omitUndefined({
    branch: run.branch,
    headSha: run.headSha,
    worktreePath: run.worktreePath,
    dirty: run.dirty,
    uncommittedChanges: run.uncommittedChanges,
    changedPaths: run.changedPaths,
    diffStat: run.diffStat,
    pullRequestUrls: run.pullRequestUrls,
  });
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/** The fresh session keeps the run's hierarchy mode. An active run without one started before modes existed. */
function preservedHierarchyMode(deps: T3ServiceDeps, run: AgentRun): HierarchyMode {
  if (run.hierarchyMode) return run.hierarchyMode;
  return isActiveAgentRunState(run.state) ? "legacy" : (deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE);
}

/** Refuses a fresh session while the thread is mid-turn. Resolves `undefined` when the host went away. */
async function requireIdleThread({ mcpClient, run }: ReplyTarget): Promise<T3McpClient | undefined> {
  if (!mcpClient || isQueuedThreadId(run.threadId)) return mcpClient;
  const idle = await ifT3Reachable(() => requireIdleT3ThreadState(mcpClient, run.threadId));
  return idle && mcpClient;
}

/** The model of the fresh session: the requested one, with a comment when it differs, or the run's own. */
async function resolveFreshSessionModel(
  deps: T3ServiceDeps,
  target: ReplyTarget,
  input: ReplyToTaskT3RunInput,
): Promise<FreshSessionModel> {
  const { run } = target;
  const mcpClient = await requireIdleThread(target);
  const requested = input.modelSelection;
  if (!requested) {
    const { providerInstanceId, model, modelOptions: options } = run;
    return { mcpClient, selection: { providerInstanceId, model, options } };
  }

  const canRead = mcpClient && !isQueuedThreadId(run.threadId);
  const current = canRead ? await ifT3Reachable(() => mcpClient.readThreadModel(run.threadId)) : undefined;
  const switched = describeModelSwitch(current?.value, run, requested);
  return {
    mcpClient: canRead && !current ? undefined : mcpClient,
    selection: requested,
    ...(switched ? { switchComment: await addModelSwitchComment(deps, run.taskId, switched, input.actor) } : {}),
  };
}

/** Adds the reply to the task and builds the prompt that seeds the fresh session with it. */
async function buildFreshSessionPrompt(
  deps: T3ServiceDeps,
  { task, run, handoffPacket, role }: ReplyTarget & { readonly role: RunRole | undefined },
  input: ReplyToTaskT3RunInput,
  runId: string,
): Promise<{ readonly comment: Comment; readonly built: BuiltT3LaunchPrompt }> {
  const [project, checkpoint, parentTask] = await Promise.all([
    deps.storage.getProject(task.projectId),
    latestCheckpoint(deps.storage, task.id),
    run.parentTaskId ? deps.storage.getTask(run.parentTaskId) : null,
  ]);
  const parent = run.parentTaskId
    ? { taskId: run.parentTaskId, label: parentTask ? await labelTask(deps.storage, parentTask) : undefined }
    : undefined;
  const context = await loadPromptContext(deps, task, project ?? undefined, parent);
  const comment = await addReplyComment(deps, task.id, input);
  const code = taskCode(task, project ?? undefined);
  const projectBrief = await loadRoleProjectBrief(deps, role, task.projectId);
  const built = buildT3LaunchPrompt({
    ...context,
    ...(handoffPacket ? { comments: [] } : {}),
    approvalGates: roleApprovalGates(role, context.approvalGates),
    gitMetadataRunId: runId,
    task,
    taskCode: code,
    projectName: project?.name,
    checkpoint,
    priorGitMetadata: priorGitMetadata(run),
    followUpComment: {
      author: comment.author ?? DEFAULT_COMMENT_AUTHOR_LABEL,
      body: comment.body,
      attachments: await resolveCommentAttachments(deps.storage, task.id, comment.body),
    },
    clientRequestId: `${code ?? task.id}:${runId}`,
  });
  return { comment, built: { ...built, prompt: withRolePrompt(role, built.prompt, { projectBrief, handoffPacket }) } };
}

/** What the replacement run keeps from the run it settles. */
function freshSessionColumns(deps: T3ServiceDeps, { run, hostId }: ReplyTarget, role: RunRole | undefined) {
  return {
    ...runRoleFields(role),
    hostId,
    t3ProjectId: run.t3ProjectId,
    workspaceStrategy: run.workspaceStrategy ?? "worktree",
    parentTaskId: run.parentTaskId,
    hierarchyMode: preservedHierarchyMode(deps, run),
  };
}

/** Settles the run's thread and starts a checkpoint-seeded one with the reply (#BIT-165). */
export async function replyInFreshSession(
  deps: T3ServiceDeps,
  target: ReplyTarget,
  input: ReplyToTaskT3RunInput,
): Promise<ReplyToTaskT3RunResult> {
  const { task, run, hostId, now } = target;
  const { mcpClient, selection, switchComment } = await resolveFreshSessionModel(deps, target, input);
  const existingWorktree = await resolveExistingWorktree(mcpClient, run);
  const runId = defaultIdGenerator();
  const role = await requireTaskRunRole(deps, task, now);
  const { comment, built } = await buildFreshSessionPrompt(deps, { ...target, role }, input, runId);
  await deps.store.requests.cancel(task.id, now);
  const session = freshSessionColumns(deps, target, role);
  const launchPayload: QueuedLaunchPayload = {
    ...session,
    ...built,
    ...omitFalsy({
      providerInstanceId: selection.providerInstanceId,
      model: selection.model,
      options: selection.options,
      worktreePath: existingWorktree?.worktreePath,
      branch: existingWorktree?.branch ?? run.branch,
    }),
    settleThreadId: isQueuedThreadId(run.threadId) ? undefined : run.threadId,
    settleThreadPriorState: isQueuedThreadId(run.threadId) ? undefined : run.state,
    actor: input.actor,
  };
  await deps.store.requests.enqueue({
    id: runId,
    hostId,
    taskId: task.id,
    kind: "launch",
    payload: JSON.stringify(launchPayload),
    now,
    launch: {
      ...session,
      ...launchSelectionColumns(selection),
      id: runId,
      taskId: task.id,
      threadId: queuedThreadId(runId),
      state: "queued",
      startedBy: input.actor,
      startedAt: now,
      updatedAt: now,
    },
  });

  const delivery = await deliverQueuedRequests(deps, task.id, mcpClient);
  return { comment, ...omitFalsy({ switchComment }), run: requirePersistedRun(delivery.run) };
}
