/**
 * Moves a task to its next role on its own (#BIT-238). The handoff records the router's choice
 * while the source run is still in its turn; the switch and the next launch happen once that turn
 * ends. Anything the router may not do on its own becomes `needsHuman` on the task.
 */
import {
  DEFAULT_ROLE_TRANSITION_SETTINGS,
  NEEDS_HUMAN_MAX,
  ROLE_ROUTER_ACTOR,
  ROLE_TRANSITION_ESCALATION_PREFIX,
  decideRoleTransition,
  type AgentRun,
  type RoleTransitionDecision,
  type RoleTransitionSettings,
  type Task,
  type TaskHandoff,
  type TransitionTarget,
} from "@bitig/core";
import { listOrgRoles, loadRunRole } from "./org-roles";
import { launchTaskInT3, type T3ServiceDeps } from "./t3/service";

export async function loadTransitionSettings(deps: T3ServiceDeps): Promise<RoleTransitionSettings> {
  return (await deps.store.orgRoles.getRoleTransitions()) ?? DEFAULT_ROLE_TRANSITION_SETTINGS;
}

export async function planRoleTransition(
  deps: T3ServiceDeps,
  input: { taskId: string; sourceRoleId: string; suggestedSlug: string | null; maxHops: number },
): Promise<RoleTransitionDecision> {
  const now = deps.now?.() ?? Date.now();
  const [source, roles, history] = await Promise.all([
    loadRunRole(deps.store.orgRoles, deps.store.orgId, input.sourceRoleId, now),
    listOrgRoles(deps.store.orgRoles, deps.store.orgId, now),
    deps.store.handoffs.list(input.taskId),
  ]);
  const targets = (source?.handoffTargets ?? []).flatMap((slug): TransitionTarget[] => {
    const role = roles.find((candidate) => candidate.slug === slug);
    return role ? [{ roleId: role.templateId, slug, autonomy: role.autonomy }] : [];
  });
  return decideRoleTransition({ ...input, targets, history: history.reverse() });
}

async function comment(deps: T3ServiceDeps, taskId: string, body: string): Promise<void> {
  await deps.storage.addComment({ taskId, author: ROLE_ROUTER_ACTOR, authorType: "agent", body });
}

async function escalate(deps: T3ServiceDeps, taskId: string, reason: string): Promise<void> {
  const needsHuman = `${ROLE_TRANSITION_ESCALATION_PREFIX} ${reason}`.slice(0, NEEDS_HUMAN_MAX);
  await deps.storage.updateTask(taskId, { needsHuman }, { actor: ROLE_ROUTER_ACTOR });
  await comment(deps, taskId, needsHuman);
}

/** Logs the router's decision on the task, and asks for a person when it may not proceed. */
export async function recordRoleTransition(
  deps: T3ServiceDeps,
  taskId: string,
  decision: RoleTransitionDecision,
): Promise<void> {
  if (decision.kind === "escalate") await escalate(deps, taskId, decision.reason);
  if (decision.kind === "proceed") await comment(deps, taskId, `${decision.reason} It starts when this turn ends.`);
}

/** Launching checks approval only when a task starts, so a revoked approval is checked here. */
function isAwaitingRouter(task: Task, run: AgentRun): boolean {
  return task.status === "in_progress" && !task.pendingApproval && !task.needsHuman && task.roleId === run.roleId;
}

/** The finished run's handoff, when the task is still waiting for the router to act on it. */
async function findPendingHandoff(deps: T3ServiceDeps, run: AgentRun): Promise<TaskHandoff | undefined> {
  if (run.state !== "finished" || !run.roleId || run.awaitingApproval) return undefined;
  const handoff = await deps.store.handoffs.latest(run.taskId);
  if (handoff?.runId !== run.id || handoff.confirmedAt) return undefined;
  const task = await deps.storage.getTask(run.taskId);
  return task && isAwaitingRouter(task, run) ? handoff : undefined;
}

async function startNextRun(deps: T3ServiceDeps, previous: AgentRun): Promise<void> {
  const launched = await launchTaskInT3(deps, {
    taskRef: previous.taskId,
    actor: ROLE_ROUTER_ACTOR,
    workspaceStrategy: previous.workspaceStrategy,
  });
  // A work queue reservation hands back the old run instead of starting a new one.
  if (launched.run.id === previous.id) throw new Error("the work queue kept the previous run");
}

/** Called when a run's turn ends: confirms the router's choice and starts that role, once. */
export async function advanceHandoff(deps: T3ServiceDeps, run: AgentRun): Promise<void> {
  const settings = await loadTransitionSettings(deps);
  if (!settings.automatic) return;
  const handoff = await findPendingHandoff(deps, run);
  if (!handoff) return;
  const decision = await planRoleTransition(deps, {
    taskId: run.taskId,
    sourceRoleId: handoff.sourceRoleId,
    suggestedSlug: handoff.packet.suggested_next_role,
    maxHops: settings.maxHops,
  });
  if (decision.kind !== "proceed") return;
  if (run.parentTaskId) {
    await escalate(
      deps,
      run.taskId,
      `umbrella child runs are not advanced automatically. Confirm \`${decision.target.slug}\`.`,
    );
    return;
  }
  // The compare-and-set lets only one of several concurrent pollers launch the next run.
  const claimed = await deps.store.handoffs.confirm({
    handoff,
    nextRoleId: decision.target.roleId,
    actor: ROLE_ROUTER_ACTOR,
  });
  if (!claimed) return;
  try {
    await startNextRun(deps, run);
  } catch (error) {
    console.error("starting the next role run failed", { taskId: run.taskId, error });
    const message = error instanceof Error ? error.message : "unknown error";
    await escalate(
      deps,
      run.taskId,
      `\`${decision.target.slug}\` could not start (${message}). Start it from the task.`,
    );
  }
}
