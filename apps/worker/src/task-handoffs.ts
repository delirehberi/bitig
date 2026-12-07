import {
  HandoffPacketSchema,
  NotFoundError,
  isActiveAgentRunState,
  resolveTaskRef,
  type AgentRun,
  type HandoffPacket,
  type TaskHandoff,
} from "@bitig/core";
import { ForbiddenRoleError } from "./auth";
import { listOrgRoles, loadRunRole } from "./org-roles";
import { enqueueCuration, type CurationQueue } from "./project-memory/curation-queue";
import type { T3ServiceDeps } from "./t3/service";

export class HandoffConflict extends Error {}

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
  if (packet.suggested_next_role && !role.handoffTargets.includes(packet.suggested_next_role)) {
    throw new HandoffConflict("Suggested next role is not in the current role's handoff_targets");
  }
  if (packet.suggested_next_role) {
    const roles = await listOrgRoles(deps.store.orgRoles, deps.store.orgId, Date.now());
    if (!roles.some((candidate) => candidate.slug === packet.suggested_next_role)) {
      throw new HandoffConflict("Suggested next role is unavailable");
    }
  }
  options.signal.throwIfAborted();
  const handoff = await deps.store.handoffs.add({ taskId, runId: run.id, sourceRoleId: run.roleId, packet });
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
  if (latest.packet.suggested_next_role !== input.nextRole || !role?.handoffTargets.includes(input.nextRole)) {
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
  const task = await deps.storage.getTask(taskId, options);
  if (task) await deps.publishRealtime?.({ type: "task.updated", task });
  return confirmed;
}
