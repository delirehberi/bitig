import {
  type AgentRun,
  checkStatusChange,
  DEFAULT_HIERARCHY_MODE,
  type HierarchyMode,
  NotFoundError,
  type Project,
  resolveTaskRef,
  type T3ModelSelectionOption,
  type T3RuntimeMode,
  type T3WorkspaceStrategy,
  type Task,
  taskCode,
} from "@bitig/core";
import { requireT3ConnectionForQueue } from "./connection";
import { currentTime, makeValidationIssue, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { assertChildLaunchParallelGate, requireUmbrellaParent, type UmbrellaParent } from "./umbrella-parent";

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

/** A task that passed every launch gate, with the host and T3 project it runs in. */
export interface LaunchTarget {
  readonly task: Task;
  readonly project: Project;
  readonly code: string | undefined;
  readonly parent: UmbrellaParent | undefined;
  readonly hierarchyMode: HierarchyMode;
  readonly hostId: string;
  readonly t3ProjectId: string;
  readonly workspaceStrategy: T3WorkspaceStrategy;
  readonly now: number;
}

async function requireLaunchableTask(deps: T3ServiceDeps, taskRef: string): Promise<{ task: Task; project: Project }> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) throw new NotFoundError("task", taskId);
  if (task.status === "archived") {
    makeValidationIssue("taskId", `Archived task ${task.id} cannot be launched in T3.`);
  }
  const project = await deps.storage.getProject(task.projectId);
  if (!project) throw new NotFoundError("project", task.projectId);
  return { task, project };
}

/**
 * Enforces pendingApproval and unfinished dependency gates (same rules as an agent moving to in_progress).
 * In legacy mode, a dependency on the umbrella task does not block its child; in explicit mode (#BIT-195),
 * containment and dependsOn are orthogonal so dependsOn always gates launches.
 */
async function assertLaunchGates(deps: T3ServiceDeps, task: Task, parent: UmbrellaParent | undefined): Promise<void> {
  const ignoredParentId = parent?.effectiveMode === "legacy" ? parent.task.id : undefined;
  await checkStatusChange({
    storage: deps.storage,
    id: task.id,
    status: "in_progress",
    context: "startT3Thread",
    opts: {
      requireApproval: true,
      ...(ignoredParentId ? { dependsOn: (task.dependsOn ?? []).filter((id) => id !== ignoredParentId) } : {}),
    },
  });
}

async function requireLaunchHost(
  deps: T3ServiceDeps,
  project: Project,
): Promise<Pick<LaunchTarget, "hostId" | "t3ProjectId">> {
  const mapping = await deps.store.getProjectMapping(project.id);
  if (!mapping) {
    makeValidationIssue(
      "projectId",
      `Project "${project.name}" is not mapped to a T3 project. Map it in Settings first.`,
    );
  }
  const hostId = requireRecordedHostId(mapping.hostId);
  await requireT3ConnectionForQueue({ store: deps.store, encryptionKey: deps.encryptionKey, hostId });
  return { hostId, t3ProjectId: mapping.t3ProjectId };
}

/** Checks every gate of a launch and resolves where it runs. Nothing is changed yet. */
export async function resolveLaunchTarget(deps: T3ServiceDeps, options: LaunchTaskInT3Options): Promise<LaunchTarget> {
  const now = currentTime(deps);
  const { task, project } = await requireLaunchableTask(deps, options.taskRef);
  const parent = options.parentTaskRef ? await requireUmbrellaParent(deps, task, options.parentTaskRef) : undefined;
  if (parent && options.workspaceStrategy === "root") {
    makeValidationIssue(
      "workspaceStrategy",
      'Child tasks started from an umbrella session must run in an isolated git worktree (workspaceStrategy: "worktree"), never the root checkout.',
    );
  }
  await assertLaunchGates(deps, task, parent);

  const code = taskCode(task, project);
  if (parent) {
    await assertChildLaunchParallelGate(deps, parent, { task, code }, now);
  }
  return {
    task,
    project,
    code,
    parent,
    hierarchyMode: parent?.effectiveMode ?? deps.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
    ...(await requireLaunchHost(deps, project)),
    workspaceStrategy: options.workspaceStrategy ?? "worktree",
    now,
  };
}
