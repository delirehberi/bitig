import {
  HandoffPacketSchema,
  NotFoundError,
  ROLE_TRANSITION_ESCALATION_PREFIX,
  buildCurationCandidates,
  handoffNextRoleSlug,
  isActiveAgentRunState,
  resolveTaskRef,
  type AgentRun,
  type HandoffPacket,
  type RoleTransitionDecision,
  type Task,
  type TaskHandoff,
} from "@bitig/core";
import { ForbiddenRoleError } from "./auth";
import { listOrgRoles, loadRunRole, type RunRole } from "./org-roles";
import { enqueueCuration, type CurationQueue } from "./project-memory/curation-queue";
import { loadTransitionSettings, planRoleTransition, recordRoleTransition } from "./role-transitions";
import type { T3ServiceDeps } from "./t3/service";

export class HandoffConflict extends Error {}

/** A review that hands work back is a bounce: the one handoff that yields a `gotcha` candidate (#BIT-241). */
function isReviewBounce(packet: HandoffPacket, sourceRoleId: string): boolean {
  return buildCurationCandidates(packet, sourceRoleId).some((candidate) => candidate.kind === "gotcha");
}

/**
 * With automatic handoffs the router decides what to do with the suggestion; otherwise a person
 * confirms it later, so a suggestion that could never be confirmed is rejected here.
 */
async function routeSuggestion(
  deps: T3ServiceDeps,
  input: { taskId: string; role: RunRole; suggestedSlug: string | null },
): Promise<RoleTransitionDecision | undefined> {
  const { taskId, role, suggestedSlug } = input;
  const settings = await loadTransitionSettings(deps);
  if (settings.automatic) {
    return planRoleTransition(deps, {
      taskId,
      sourceRoleId: role.templateId,
      suggestedSlug,
      maxHops: settings.maxHops,
    });
  }
  if (!suggestedSlug) return undefined;
  if (!role.handoffTargets.includes(suggestedSlug)) {
    throw new HandoffConflict("Suggested next role is not in the current role's handoff_targets");
  }
  const roles = await listOrgRoles(deps.store.orgRoles, deps.store.orgId, Date.now());
  if (!roles.some((candidate) => candidate.slug === suggestedSlug)) {
    throw new HandoffConflict("Suggested next role is unavailable");
  }
  return undefined;
}

interface SubmitOptions {
  run?: AgentRun | undefined;
  signal: AbortSignal;
  curationQueue?: CurationQueue | undefined;
}

async function requireTask(deps: T3ServiceDeps, ref: string, options: SubmitOptions): Promise<Task> {
  const task = await deps.storage.getTask(await resolveTaskRef(deps.storage, ref, options), options);
  if (!task) throw new NotFoundError("task", ref);
  return task;
}

/** The task's current active role-assigned run, when its role may hand off. */
async function requireHandoffRun(
  deps: T3ServiceDeps,
  ref: string,
  options: SubmitOptions,
): Promise<{ taskId: string; run: AgentRun & { roleId: string }; role: RunRole }> {
  const task = await requireTask(deps, ref, options);
  const taskId = task.id;
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (options.run && options.run.id !== run?.id) throw new ForbiddenRoleError("Cannot hand off another task's run");
  if (!run?.roleId || !isActiveAgentRunState(run.state) || task.roleId !== run.roleId) {
    throw new HandoffConflict("Handoff requires the task's current active role-assigned run");
  }
  const role = await loadRunRole(deps.store.orgRoles, deps.store.orgId, run.roleId, Date.now());
  if (!role?.toolAllowlist.includes("handoff_task")) throw new ForbiddenRoleError("Role does not allow handoff_task");
  return { taskId, run: { ...run, roleId: run.roleId }, role };
}

/** The bounced work is the run that produced the handoff before this review. */
async function recordReviewBounce(
  deps: T3ServiceDeps,
  previous: TaskHandoff | null | undefined,
  handoff: { readonly taskId: string; readonly runId: string; readonly sourceRoleId: string; packet: HandoffPacket },
): Promise<void> {
  if (!previous || previous.runId === handoff.runId) return;
  if (!isReviewBounce(handoff.packet, handoff.sourceRoleId)) return;
  const marked = await deps.store.runOutcomes.markBounced(previous.runId, handoff.packet.summary);
  if (marked) return;
  console.error("review bounce not recorded: the bounced run has no outcome yet", {
    taskId: handoff.taskId,
    runId: previous.runId,
  });
}

export async function submitTaskHandoff(
  deps: T3ServiceDeps,
  input: { taskId: string; packet: HandoffPacket },
  options: SubmitOptions,
): Promise<TaskHandoff> {
  options.signal.throwIfAborted();
  const packet = HandoffPacketSchema.parse(input.packet);
  const { taskId, run, role } = await requireHandoffRun(deps, input.taskId, options);
  const decision = await routeSuggestion(deps, { taskId, role, suggestedSlug: packet.suggested_next_role });
  options.signal.throwIfAborted();
  const nextRoleId = decision && decision.kind !== "none" ? decision.target?.roleId : undefined;
  const previous = await deps.store.handoffs.latest(taskId);
  const added = { taskId, runId: run.id, sourceRoleId: run.roleId, packet };
  const handoff = await deps.store.handoffs.add({ ...added, nextRoleId });
  await recordReviewBounce(deps, previous, added);
  if (decision) await recordRoleTransition(deps, taskId, decision);
  if (options.curationQueue) {
    await enqueueCuration(options.curationQueue, handoff, {
      orgId: deps.store.orgId,
      sourceCommit: run.headSha ?? null,
    });
  }
  await deps.publishRealtime?.({ type: "sync" });
  return handoff;
}

/** The role a person may confirm: the packet's suggestion, still allowed by the source role. */
async function requireConfirmableRole(deps: T3ServiceDeps, latest: TaskHandoff, nextRole: string) {
  const role = await loadRunRole(deps.store.orgRoles, deps.store.orgId, latest.sourceRoleId, Date.now());
  if (handoffNextRoleSlug(latest) !== nextRole || !role?.handoffTargets.includes(nextRole)) {
    throw new HandoffConflict("Next role must match the packet and current handoff_targets");
  }
  const roles = await listOrgRoles(deps.store.orgRoles, deps.store.orgId, Date.now());
  const target = roles.find((candidate) => candidate.slug === nextRole);
  if (!target) throw new NotFoundError("org_role", nextRole);
  return target;
}

/** Confirming answers what a stopped transition asked for; any other needsHuman stays. */
async function publishConfirmedTask(
  deps: T3ServiceDeps,
  taskId: string,
  options: { actor: string; signal: AbortSignal },
): Promise<void> {
  let task = await deps.storage.getTask(taskId, options);
  if (task?.needsHuman?.startsWith(ROLE_TRANSITION_ESCALATION_PREFIX)) {
    task = await deps.storage.updateTask(taskId, { needsHuman: null }, { actor: options.actor });
  }
  if (task) await deps.publishRealtime?.({ type: "task.updated", task });
}

export async function confirmTaskHandoff(
  deps: T3ServiceDeps,
  input: { taskId: string; handoffId: string; nextRole: string },
  options: { actor: string; signal: AbortSignal },
): Promise<TaskHandoff> {
  const taskId = await resolveTaskRef(deps.storage, input.taskId, options);
  const latest = await deps.store.handoffs.latest(taskId);
  if (latest?.id !== input.handoffId || latest.confirmedAt)
    throw new HandoffConflict("Handoff is stale or already confirmed");
  const target = await requireConfirmableRole(deps, latest, input.nextRole);
  options.signal.throwIfAborted();
  if (!(await deps.store.handoffs.confirm({ handoff: latest, nextRoleId: target.templateId, actor: options.actor }))) {
    throw new HandoffConflict("The task role or latest handoff changed; reload before confirming");
  }
  const confirmed = await deps.store.handoffs.latest(taskId);
  if (!confirmed) throw new HandoffConflict("Confirmed handoff is no longer available");
  await publishConfirmedTask(deps, taskId, options);
  return confirmed;
}
