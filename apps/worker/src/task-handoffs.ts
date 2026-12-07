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

export async function submitTaskHandoff(
  deps: T3ServiceDeps,
  input: { taskId: string; packet: HandoffPacket },
  options: { run?: AgentRun | undefined; signal: AbortSignal; curationQueue?: CurationQueue | undefined },
): Promise<TaskHandoff> {
  options.signal.throwIfAborted();
  const packet = HandoffPacketSchema.parse(input.packet);
  const taskId = await resolveTaskRef(deps.storage, input.taskId, options);
  const task = await deps.storage.getTask(taskId, options);
  if (!task) throw new NotFoundError("task", input.taskId);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (options.run && options.run.id !== run?.id) throw new ForbiddenRoleError("Cannot hand off another task's run");
  if (!run?.roleId || !isActiveAgentRunState(run.state) || task.roleId !== run.roleId) {
    throw new HandoffConflict("Handoff requires the task's current active role-assigned run");
  }
  const role = await loadRunRole(deps.store.orgRoles, deps.store.orgId, run.roleId, Date.now());
  if (!role?.toolAllowlist.includes("handoff_task")) throw new ForbiddenRoleError("Role does not allow handoff_task");
  const decision = await routeSuggestion(deps, { taskId, role, suggestedSlug: packet.suggested_next_role });
  options.signal.throwIfAborted();
  const nextRoleId = decision && decision.kind !== "none" ? decision.target?.roleId : undefined;
  const previous = await deps.store.handoffs.latest(taskId);
  const handoff = await deps.store.handoffs.add({
    taskId,
    runId: run.id,
    sourceRoleId: run.roleId,
    packet,
    nextRoleId,
  });
  // The bounced work is the run that produced the handoff before this review.
  if (previous && previous.runId !== run.id && isReviewBounce(packet, run.roleId)) {
    const marked = await deps.store.runOutcomes.markBounced(previous.runId, packet.summary);
    if (!marked)
      console.error("review bounce not recorded: the bounced run has no outcome yet", {
        taskId,
        runId: previous.runId,
      });
  }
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

export async function confirmTaskHandoff(
  deps: T3ServiceDeps,
  input: { taskId: string; handoffId: string; nextRole: string },
  options: { actor: string; signal: AbortSignal },
): Promise<TaskHandoff> {
  const taskId = await resolveTaskRef(deps.storage, input.taskId, options);
  const latest = await deps.store.handoffs.latest(taskId);
  if (latest?.id !== input.handoffId || latest.confirmedAt)
    throw new HandoffConflict("Handoff is stale or already confirmed");
  const role = await loadRunRole(deps.store.orgRoles, deps.store.orgId, latest.sourceRoleId, Date.now());
  if (handoffNextRoleSlug(latest) !== input.nextRole || !role?.handoffTargets.includes(input.nextRole)) {
    throw new HandoffConflict("Next role must match the packet and current handoff_targets");
  }
  const roles = await listOrgRoles(deps.store.orgRoles, deps.store.orgId, Date.now());
  const target = roles.find((candidate) => candidate.slug === input.nextRole);
  if (!target) throw new NotFoundError("org_role", input.nextRole);
  options.signal.throwIfAborted();
  if (!(await deps.store.handoffs.confirm({ handoff: latest, nextRoleId: target.templateId, actor: options.actor }))) {
    throw new HandoffConflict("The task role or latest handoff changed; reload before confirming");
  }
  const confirmed = await deps.store.handoffs.latest(taskId);
  if (!confirmed) throw new HandoffConflict("Confirmed handoff is no longer available");
  let task = await deps.storage.getTask(taskId, options);
  // Confirming answers what a stopped transition asked for; any other needsHuman stays.
  if (task?.needsHuman?.startsWith(ROLE_TRANSITION_ESCALATION_PREFIX)) {
    task = await deps.storage.updateTask(taskId, { needsHuman: null }, { actor: options.actor });
  }
  if (task) await deps.publishRealtime?.({ type: "task.updated", task });
  return confirmed;
}
