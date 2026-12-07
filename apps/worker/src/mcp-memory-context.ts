import type { Context } from "hono";
import { NotFoundError, ValidationError, hasMinimumOrgRole, resolveTaskRef, type Task } from "@bitig/core";
import { D1OrgRoleStore } from "@bitig/storage-d1";
import type { AppEnv } from "./app-env";
import { ForbiddenRoleError } from "./auth";
import { loadMcpAgentRun } from "./mcp-run-token";
import { loadRunRole } from "./org-roles";

export interface MemoryContextRefs {
  readonly runId?: string | undefined;
  readonly taskId?: string | undefined;
}

interface ResolvedMemoryMcpContext {
  readonly projectId: string;
  readonly allowedRoleScopes?: readonly string[] | undefined;
}

interface MemoryRequest {
  readonly context: Context<AppEnv>;
  readonly orgId: string;
  readonly signal: AbortSignal;
}

interface MemoryTarget {
  readonly projectId: string;
  readonly roleId: string | undefined;
}

async function findTask({ context, signal }: MemoryRequest, ref: string): Promise<Task | null> {
  const storage = context.get("storage");
  return storage.getTask(await resolveTaskRef(storage, ref, { signal }), { signal });
}

/** A run reads only its own project's memory, even when it names another task. */
async function runTarget(
  request: MemoryRequest,
  run: { readonly taskId: string; readonly roleId?: string | undefined },
  requested: { readonly taskId: string | undefined; readonly runName: string },
): Promise<MemoryTarget> {
  const runTask = await request.context.get("storage").getTask(run.taskId, { signal: request.signal });
  if (!runTask) throw new NotFoundError("task", run.taskId);
  if (requested.taskId !== undefined) {
    const requestedTask = await findTask(request, requested.taskId);
    if (requestedTask?.projectId !== runTask.projectId) {
      throw new ForbiddenRoleError(`Cannot access project memory outside the ${requested.runName} run's project`);
    }
  }
  return { projectId: runTask.projectId, roleId: run.roleId };
}

async function resolveTarget(request: MemoryRequest, refs: MemoryContextRefs): Promise<MemoryTarget> {
  const { context, orgId } = request;
  const authenticatedRun = context.get("agentRun");
  if (authenticatedRun) {
    if (refs.runId !== undefined && refs.runId !== authenticatedRun.id) {
      throw new ForbiddenRoleError("Supplied runId does not match the authenticated run");
    }
    return runTarget(request, authenticatedRun, { taskId: refs.taskId, runName: "current" });
  }
  if (refs.runId !== undefined) {
    const run = await loadMcpAgentRun(context.env.DB, { orgId, runId: refs.runId });
    if (!run) throw new NotFoundError("task", refs.runId);
    return runTarget(request, run, { taskId: refs.taskId, runName: "specified" });
  }
  if (refs.taskId !== undefined) {
    const task = await findTask(request, refs.taskId);
    if (!task) throw new NotFoundError("task", refs.taskId);
    return { projectId: task.projectId, roleId: task.roleId };
  }
  throw new ValidationError("project memory context", [
    {
      code: "custom",
      path: ["taskId"],
      message:
        "Project memory requires an active run or task context: authenticate with a run token or pass runId or taskId.",
    },
  ]);
}

/** The project a memory tool call may read, and the role scopes its run or task is limited to. */
export async function resolveMemoryMcpContext(
  context: Context<AppEnv>,
  refs: MemoryContextRefs,
  signal: AbortSignal,
): Promise<ResolvedMemoryMcpContext> {
  const orgId = context.get("orgId");
  const orgRole = context.get("orgRole");
  if (!orgId || !orgRole || !hasMinimumOrgRole(orgRole, "viewer")) {
    throw new ForbiddenRoleError("Forbidden: viewer role and organisation context required to read project memory");
  }
  const { projectId, roleId } = await resolveTarget({ context, orgId, signal }, refs);
  if (!roleId) return { projectId };

  const runRole = await loadRunRole(new D1OrgRoleStore(context.env.DB, orgId), orgId, roleId, Date.now());
  if (!runRole) {
    throw new ForbiddenRoleError(`Role "${roleId}" could not be resolved for project memory access`);
  }
  return { projectId, allowedRoleScopes: [runRole.slug, runRole.templateId] };
}
