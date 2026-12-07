/** Approval gates (#BIT-288): settings, and an agent run asking a person before a risky action. */
import {
  NotFoundError,
  RequestApprovalInputSchema,
  ValidationError,
  approvalNeedsHuman,
  defaultIdGenerator,
  resolveApprovalGates,
  resolveTaskRef,
  type AgentRun,
  type ApprovalGate,
  type ApprovalGateSettings,
  type PendingApproval,
  type RequestApprovalInput,
  type RunMilestone,
  type TaskApprovalGates,
} from "@bitig/core";
import type { T3ServiceDeps } from "./service";

type ApprovalDeps = Pick<T3ServiceDeps, "store" | "storage" | "publishRealtime" | "now">;

/** States in which the agent is still in its turn and can ask. */
const ASKING_STATES = new Set<AgentRun["state"]>(["working", "waiting_for_approval", "waiting_subagent"]);

export interface RequestApprovalResult {
  readonly approvalId: string;
  readonly status: "pending";
  readonly milestone: RunMilestone;
  readonly instruction: string;
}

function refuse(message: string, input: unknown): never {
  throw new ValidationError("request_approval", [{ code: "custom", path: ["task"], input, message }]);
}

/** The gates on for a task. A failure to read them is logged and runs without gates. */
export async function loadActiveApprovalGates(
  deps: Pick<T3ServiceDeps, "store">,
  task: { readonly id: string; readonly projectId: string },
): Promise<ApprovalGate[]> {
  try {
    const [project, own] = await Promise.all([
      deps.store.approvalGates.getProject(task.projectId),
      deps.store.approvalGates.getTask(task.id),
    ]);
    return resolveApprovalGates(project, own);
  } catch (error) {
    console.error("reading approval gates failed; the run prompt lists none", { taskId: task.id, error });
    return [];
  }
}

export async function getTaskApprovalGates(
  deps: Pick<T3ServiceDeps, "store" | "storage">,
  taskRef: string,
): Promise<TaskApprovalGates> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) throw new NotFoundError("task", taskRef);
  const [project, own] = await Promise.all([
    deps.store.approvalGates.getProject(task.projectId),
    deps.store.approvalGates.getTask(task.id),
  ]);
  return { project, task: own, active: resolveApprovalGates(project, own) };
}

export async function saveTaskApprovalGates(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  taskRef: string,
  gates: ApprovalGateSettings,
  actor: string,
): Promise<TaskApprovalGates> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  if (!(await deps.storage.getTask(taskId))) throw new NotFoundError("task", taskRef);
  await deps.store.approvalGates.saveTask(taskId, { gates, actor, now: deps.now?.() ?? Date.now() });
  return getTaskApprovalGates(deps, taskId);
}

export async function getProjectApprovalGates(
  deps: Pick<T3ServiceDeps, "store" | "storage">,
  projectId: string,
): Promise<ApprovalGateSettings> {
  const project = await deps.storage.getProject(projectId);
  if (!project) throw new NotFoundError("project", projectId);
  return deps.store.approvalGates.getProject(project.id);
}

export async function saveProjectApprovalGates(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "now">,
  projectId: string,
  gates: ApprovalGateSettings,
  actor: string,
): Promise<ApprovalGateSettings> {
  const project = await deps.storage.getProject(projectId);
  if (!project) throw new NotFoundError("project", projectId);
  return deps.store.approvalGates.saveProject(project.id, { gates, actor, now: deps.now?.() ?? Date.now() });
}

async function publish(deps: ApprovalDeps, run: AgentRun, milestone: RunMilestone): Promise<void> {
  if (!deps.publishRealtime) return;
  try {
    await deps.publishRealtime({ type: "agent_run.updated", run });
    await deps.publishRealtime({ type: "run_milestone.saved", milestone });
  } catch (error) {
    console.error("Publishing an approval request failed", { taskId: run.taskId, error });
  }
}

/**
 * The agent asks before a gated action (`request_approval`): the task needs a human, the run keeps
 * the pending approval and its timeline shows a `blocked` milestone with it. The agent then ends its
 * turn; the person's answer reaches the thread through the approve/reject run controls.
 */
export async function requestRunApproval(
  deps: ApprovalDeps,
  input: RequestApprovalInput,
  options: { actor: string; signal?: AbortSignal | undefined },
): Promise<RequestApprovalResult> {
  const { task: taskRef, ...asked } = RequestApprovalInputSchema.parse(input);
  const storageOptions = options.signal ? { signal: options.signal } : {};
  // The scoped storage enforces organisation access before the unscoped run table is read.
  const taskId = await resolveTaskRef(deps.storage, taskRef, storageOptions);
  if (!(await deps.storage.getTask(taskId, storageOptions))) throw new NotFoundError("task", taskRef);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run || !ASKING_STATES.has(run.state))
    refuse("This task has no T3 run in progress to pause for approval.", taskRef);
  if (run.awaitingApproval) {
    refuse(
      `This run already waits on approval ${run.awaitingApproval.id}. End your turn and wait for the answer.`,
      taskRef,
    );
  }
  options.signal?.throwIfAborted();
  const approval: PendingApproval = { id: defaultIdGenerator(), ...asked };
  const reason = approvalNeedsHuman(approval);
  const now = deps.now?.() ?? Date.now();
  await deps.storage.updateTask(taskId, { needsHuman: reason }, { actor: options.actor });
  await deps.store.controls.setAwaitingApproval(run.id, approval, now);
  const updated = (await deps.store.getAgentRunByTaskId(taskId)) ?? run;
  const milestone = await deps.store.milestones.save({
    run: updated,
    detail: { kind: "blocked", reason, approval },
    now,
  });
  await publish(deps, updated, milestone);
  return {
    approvalId: approval.id,
    status: "pending",
    milestone,
    instruction:
      "End your turn now without taking this action or anything that depends on it, and do not poll. Bitig sends the person's answer into this thread.",
  };
}
