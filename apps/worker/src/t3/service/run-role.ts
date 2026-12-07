import { applyRoleAutonomyGates, composeRunPrompt, NotFoundError, type ApprovalGate, type Task } from "@bitig/core";
import { loadRunRole, type RunRole } from "../../org-roles";
import type { T3ServiceDeps } from "./deps";

/** The role a run started with and the versions its content came from (#BIT-231). */
export interface RunRoleFields {
  roleId?: string | undefined;
  roleTemplateVersion?: number | undefined;
  roleForkedFromVersion?: number | undefined;
}

/** The task's assigned role, or `undefined` when it has none or the role no longer exists. */
export async function findTaskRunRole(
  deps: Pick<T3ServiceDeps, "store">,
  task: Task,
  now: number,
): Promise<RunRole | undefined> {
  return task.roleId ? loadRunRole(deps.store.orgRoles, deps.store.orgId, task.roleId, now) : undefined;
}

/** Like `findTaskRunRole`, refusing a task whose assigned role no longer exists. */
export async function requireTaskRunRole(
  deps: Pick<T3ServiceDeps, "store">,
  task: Task,
  now: number,
): Promise<RunRole | undefined> {
  const role = await findTaskRunRole(deps, task, now);
  if (task.roleId && !role) throw new NotFoundError("org_role", task.roleId);
  return role;
}

export function runRoleFields(role: RunRole | undefined): RunRoleFields {
  if (!role) return {};
  return {
    roleId: role.templateId,
    roleTemplateVersion: role.templateVersion,
    roleForkedFromVersion: role.forkedFromVersion,
  };
}

/** The prompt a session starts with: the role's own prompt ahead of the task's. */
export function withRolePrompt(
  role: RunRole | undefined,
  taskPrompt: string,
  context: { readonly projectBrief?: string | undefined; readonly handoffPacket?: string | undefined },
): string {
  return role ? composeRunPrompt({ ...context, role, taskPrompt }) : taskPrompt;
}

/** The approval gates a run's prompt lists, tightened by its role's autonomy (#BIT-238). */
export function roleApprovalGates(
  role: RunRole | undefined,
  gates: readonly ApprovalGate[] = [],
): readonly ApprovalGate[] {
  return role ? applyRoleAutonomyGates(role.autonomy, gates) : gates;
}

/** Only a role-bound run's prompt starts with the project brief (#BIT-239). */
export async function loadRoleProjectBrief(
  deps: Pick<T3ServiceDeps, "projectBrief">,
  role: RunRole | undefined,
  projectId: string,
): Promise<string | undefined> {
  return role ? deps.projectBrief?.(projectId) : undefined;
}
