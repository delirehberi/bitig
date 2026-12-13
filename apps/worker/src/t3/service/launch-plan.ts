import {
  type AgentRun,
  buildT3LaunchPrompt,
  type BuildT3LaunchPromptInput,
  defaultIdGenerator,
  type Task,
} from "@bitig/core";
import type { T3McpClient } from "../client/client";
import type { LaunchT3ThreadInput } from "../client/launch";
import type { RunRole } from "../../org-roles";
import { applyProviderAvailability } from "../provider-availability";
import type { T3ServiceDeps } from "./deps";
import type { LaunchTarget, LaunchTaskInT3Options } from "./launch-target";
import { loadPromptContext } from "./prompt-context";
import { type RunRoleFields, roleApprovalGates, runRoleFields, withRolePrompt } from "./run-role";
import {
  type LaunchSelection,
  launchSelectionColumns,
  resolveTaskLaunchRunSelection,
  toLaunchSelection,
} from "./run-selection";
import type { UmbrellaParent } from "./umbrella-parent";

/** Everything a launch sends to T3 and stores on the run, resolved before anything is changed. */
export interface LaunchPlan {
  readonly target: LaunchTarget;
  readonly options: LaunchTaskInT3Options;
  readonly runId: string;
  readonly actor: string;
  readonly selection: LaunchSelection;
  readonly role: RunRoleFields;
  /** The thread without its model and request ID. */
  readonly thread: Pick<
    LaunchT3ThreadInput,
    "title" | "prompt" | "workspaceStrategy" | "baseRef" | "branch" | "startFromOrigin" | "worktreePath"
  >;
  /** Whether a work queue reserved this launch. */
  readonly queueReserved: boolean;
  /** The idempotency key to send, given the task's current run. */
  readonly clientRequestId: (existingRun: AgentRun | undefined) => string;
}

type LaunchPromptContext = Omit<BuildT3LaunchPromptInput, "gitMetadataRunId" | "childBranch">;

/** Loads everything the prompt shows, except what a work queue reservation decides. */
export async function loadLaunchPromptContext(
  deps: T3ServiceDeps,
  { task, project, code, parent }: LaunchTarget,
): Promise<LaunchPromptContext> {
  const [context, childProfile] = await Promise.all([
    loadPromptContext(deps, task, project, parent && { taskId: parent.task.id, label: parent.label }),
    parent ? deps.store.getTaskRunProfile(task.id) : undefined,
  ]);
  return {
    ...context,
    task,
    taskCode: code,
    projectName: project.name,
    declaredTouches: childProfile?.touches,
  };
}

/** Checked before a work queue slot is reserved, so a launch no provider can take holds no slot. */
export async function resolveLaunchSelection(
  deps: T3ServiceDeps,
  target: LaunchTarget,
  options: LaunchTaskInT3Options,
  resolution: { readonly mcpClient: T3McpClient | undefined; readonly role: RunRole | undefined },
): Promise<LaunchSelection> {
  const { mcpClient, role } = resolution;
  const { hostId, now } = target;
  const { id: taskId, projectId } = target.task;
  const { providerInstanceId, model, options: modelOptions, level } = options;
  const resolved = await resolveTaskLaunchRunSelection(deps, {
    taskId,
    projectId,
    hostId,
    providerInstanceId,
    model,
    options: modelOptions,
    level,
    roleDefaultLevel: role?.defaultRunProfile,
    now,
  });
  return toLaunchSelection(
    await applyProviderAvailability(deps.store, {
      hostId,
      projectId,
      resolved,
      now,
      loadCatalog: mcpClient && (() => mcpClient.listModelCapabilities()),
    }),
  );
}

/** A child's worktree starts from the umbrella's local branch or commit, not from origin (#BIT-190). */
function umbrellaWorktree({ run }: UmbrellaParent) {
  return { baseRef: run.branch ?? run.headSha ?? undefined, startFromOrigin: false };
}

function launchCheckout(input: {
  readonly existingWorktree: { readonly worktreePath: string; readonly branch?: string | undefined } | undefined;
  readonly parent: UmbrellaParent | undefined;
  readonly branch: string | undefined;
}) {
  const { existingWorktree, parent, branch } = input;
  if (existingWorktree) return { worktreePath: existingWorktree.worktreePath, branch };
  return { ...(parent ? umbrellaWorktree(parent) : {}), branch };
}

/** A relaunch of a task that already has a run needs its own request ID. */
function clientRequestIdFor(ids: {
  readonly reservation: { readonly clientRequestId: string } | undefined;
  readonly requested: string | undefined;
  readonly built: string;
  readonly runId: string;
}): LaunchPlan["clientRequestId"] {
  return (existingRun) =>
    ids.reservation?.clientRequestId ?? ids.requested ?? (existingRun ? `${ids.built}:${ids.runId}` : ids.built);
}

function launchActor(actor: string | undefined): string {
  return (actor?.trim() ?? "") || "t3";
}

export function planLaunch(
  target: LaunchTarget,
  options: LaunchTaskInT3Options,
  resolved: {
    readonly promptContext: LaunchPromptContext;
    readonly selection: LaunchSelection;
    readonly role: RunRole | undefined;
    readonly projectBrief: string | undefined;
    /** The confirmed handoff from the previous role; it replaces the comment history (#BIT-235). */
    readonly handoffPacket: string | undefined;
    readonly reservation: { readonly runId: string; readonly clientRequestId: string } | undefined;
    /** Prior checkout to bind instead of creating `bitig/<code>` again (#BIT-422). */
    readonly existingWorktree?: { readonly worktreePath: string; readonly branch?: string | undefined } | undefined;
  },
): LaunchPlan {
  const { task, code, parent, workspaceStrategy } = target;
  const { selection, reservation, existingWorktree } = resolved;
  const runId = reservation?.runId ?? defaultIdGenerator();
  const defaultBranch = parent || reservation ? `bitig/${code ?? task.id}` : undefined;
  const branch = existingWorktree?.branch ?? defaultBranch;
  const { title, prompt, clientRequestId } = buildT3LaunchPrompt({
    ...resolved.promptContext,
    ...(resolved.handoffPacket ? { comments: [] } : {}),
    approvalGates: roleApprovalGates(resolved.role, resolved.promptContext.approvalGates),
    gitMetadataRunId: runId,
    childBranch: branch,
  });
  const requestIds = { reservation, requested: options.clientRequestId, built: clientRequestId, runId };
  return {
    target,
    options,
    runId,
    actor: launchActor(options.actor),
    selection,
    role: runRoleFields(resolved.role),
    thread: {
      title,
      prompt: withRolePrompt(resolved.role, prompt, resolved),
      workspaceStrategy,
      ...launchCheckout({ existingWorktree, parent, branch }),
    },
    queueReserved: reservation !== undefined,
    clientRequestId: clientRequestIdFor(requestIds),
  };
}

/** The run columns every launch stores, whether it is sent now or queued. */
export function launchRunColumns(plan: LaunchPlan) {
  const { task, parent, hostId, t3ProjectId, workspaceStrategy, hierarchyMode, now } = plan.target;
  return {
    id: plan.runId,
    taskId: task.id,
    hostId,
    t3ProjectId,
    ...launchSelectionColumns(plan.selection),
    workspaceStrategy,
    parentTaskId: parent?.task.id,
    hierarchyMode,
    ...plan.role,
    startedBy: plan.actor,
    startedAt: now,
    updatedAt: now,
  };
}

export async function moveTaskToInProgress(deps: T3ServiceDeps, { target, actor }: LaunchPlan): Promise<Task> {
  const { task } = target;
  return task.status === "in_progress" ? task : deps.storage.updateTask(task.id, { status: "in_progress" }, { actor });
}
