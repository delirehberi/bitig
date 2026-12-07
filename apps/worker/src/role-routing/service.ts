/**
 * Creates tasks with a role chosen by the organisation's routing rules, falling back to the AI
 * router (#BIT-236). Routing is opt-in: only an organisation that has saved role routing settings
 * gets routed tasks, and each routed decision is logged on the task as a comment. A routing failure
 * after opt-in never blocks task creation: the task is created without a role and says why.
 */
import {
  decideTaskRole,
  type CreateTaskInput,
  type OperationOptions,
  type RoleCard,
  type RoleRoutingDecision,
  type RoleRoutingSettings,
  type Task,
} from "@bitig/core";
import { listOrgRoles } from "../org-roles";
import type { T3ServiceDeps } from "../t3/service";
import { resolveWorkQueueRouterState } from "../work-queue/parse-fallback";
import { createRoleModelAsker } from "./model";

export const ROLE_ROUTER_COMMENT_AUTHOR = "role-router";

/** Creates a task. An explicit `roleId` is kept as given; an opted-in organisation routes the role before saving. */
export async function createTaskWithRole(
  deps: T3ServiceDeps,
  input: CreateTaskInput,
  opts?: OperationOptions,
): Promise<Task> {
  if (input.roleId !== undefined) {
    return deps.storage.saveTask(input, opts);
  }
  const settings = await readRoutingSettings(deps);
  if (settings === undefined) {
    return deps.storage.saveTask(input, opts);
  }

  let routed: { readonly roleId: string; readonly decision: RoleRoutingDecision } | undefined;
  let failure: string | undefined;
  try {
    routed = await routeNewTask(deps, input, settings);
  } catch (error: unknown) {
    failure = error instanceof Error ? error.message : "unknown error";
    console.warn("role routing failed; creating the task without a role", { error });
  }

  const task = await deps.storage.saveTask(routed ? { ...input, roleId: routed.roleId } : input, opts);
  const body = routed
    ? describeDecision(routed.decision)
    : `Role routing failed: ${failure ?? "unknown error"}. The task has no role.`;
  await deps.storage.addComment(
    { taskId: task.id, author: ROLE_ROUTER_COMMENT_AUTHOR, authorType: "agent", body },
    opts,
  );
  return task;
}

/**
 * The organisation's saved routing settings, or undefined when it never opted in. An unreadable
 * settings row is treated as not opted in, so a storage fault never stops task creation.
 */
async function readRoutingSettings(deps: T3ServiceDeps): Promise<RoleRoutingSettings | undefined> {
  try {
    return await deps.store.orgRoles.getRoleRouting();
  } catch (error: unknown) {
    console.warn("reading role routing settings failed; creating the task without routing", { error });
    return undefined;
  }
}

async function routeNewTask(
  deps: T3ServiceDeps,
  input: CreateTaskInput,
  settings: RoleRoutingSettings,
): Promise<{ readonly roleId: string; readonly decision: RoleRoutingDecision }> {
  const { store } = deps;
  const now = (deps.now ?? Date.now)();
  const [roles, aiRouterRecord] = await Promise.all([
    listOrgRoles(store.orgRoles, store.orgId, now),
    store.getAiRouterSettingsRecord(),
  ]);
  const cards: RoleCard[] = roles.map((role) => ({
    slug: role.slug,
    name: role.content.name,
    description: role.content.description,
    capabilities: role.content.capabilities,
  }));
  const router = await resolveWorkQueueRouterState(aiRouterRecord, deps.encryptionKey);
  const askModel =
    router.status === "ready"
      ? createRoleModelAsker({
          config: router.config,
          task: {
            projectId: input.projectId,
            labels: input.labels ?? [],
            title: input.title,
            description: input.description ?? "",
          },
          ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
        })
      : () => Promise.resolve({ ok: false as const, reason: router.reason });

  const decision = await decideTaskRole({
    task: { projectId: input.projectId, labels: input.labels ?? [] },
    settings,
    roles: cards,
    askModel,
  });
  const role = roles.find((candidate) => candidate.slug === decision.roleSlug);
  if (!role) {
    throw new Error(`routed role "${decision.roleSlug}" is not available to this organisation`);
  }
  return { roleId: role.templateId, decision };
}

function describeDecision(decision: RoleRoutingDecision): string {
  const label = `Role routing assigned \`${decision.roleSlug}\``;
  switch (decision.source) {
    case "rule":
      return `${label} by rule. ${decision.reason}`;
    case "model":
      return `${label} by model (confidence ${decision.confidence.toFixed(2)}). ${decision.reason}`;
    case "fallback":
      return `${label}. ${decision.reason}`;
  }
}
