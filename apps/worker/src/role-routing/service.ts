/**
 * Creates tasks with a role chosen by the organisation's routing rules, falling back to the AI
 * router (#BIT-236). Routing is opt-in: only an organisation that has saved role routing settings
 * gets routed tasks, and each routed decision is logged on the task as a comment. A routing failure
 * after opt-in never blocks task creation: the task is created without a role and says why.
 */
import {
  decideTaskRole,
  type CreateCommentInput,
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

const ROLE_ROUTER_COMMENT_AUTHOR = "role-router";

type AskModel = NonNullable<Parameters<typeof decideTaskRole>[0]["askModel"]>;
interface RoutingContext {
  readonly roles: Awaited<ReturnType<typeof listOrgRoles>>;
  readonly cards: RoleCard[];
  readonly router: Awaited<ReturnType<typeof resolveWorkQueueRouterState>>;
}

/** The task fields routing reads. */
export interface RoutableTask {
  readonly projectId: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly labels?: string[] | undefined;
}

/** What routing chose for one new task: the role, when it picked one, and the comment that says why. */
export interface TaskRoleRouting {
  readonly roleId?: string;
  readonly comment: Pick<CreateCommentInput, "author" | "authorType" | "body">;
}

/** Creates a task. An explicit `roleId` is kept as given; an opted-in organisation routes the role before saving. */
export async function createTaskWithRole(
  deps: T3ServiceDeps,
  input: CreateTaskInput,
  opts?: OperationOptions,
): Promise<Task> {
  if (input.roleId !== undefined) {
    return deps.storage.saveTask(input, opts);
  }
  const [routing] = (await chooseTaskRoles(deps, [input])) ?? [];
  if (routing === undefined) {
    return deps.storage.saveTask(input, opts);
  }
  const task = await deps.storage.saveTask({ ...input, ...roleFields(routing) }, opts);
  await deps.storage.addComment({ taskId: task.id, ...routing.comment }, opts);
  return task;
}

/**
 * Chooses a role for each new task before anything is written, in the order given. Returns undefined
 * when the organisation never opted in. Never throws: a task whose routing fails gets a comment saying so
 * and no role, so the other tasks are unaffected.
 */
export async function chooseTaskRoles(
  deps: T3ServiceDeps,
  tasks: readonly RoutableTask[],
): Promise<TaskRoleRouting[] | undefined> {
  const settings = await readRoutingSettings(deps);
  if (settings === undefined) return undefined;
  let context: RoutingContext;
  try {
    context = await loadRoutingContext(deps);
  } catch (error: unknown) {
    return tasks.map(() => failedRouting(error));
  }
  const routings: TaskRoleRouting[] = [];
  for (const task of tasks) {
    routings.push(await routeTask(deps, task, settings, context));
  }
  return routings;
}

/** The fields a task input takes when routing picked a role; none when it did not. */
export function roleFields(routing: TaskRoleRouting): { readonly roleId?: string } {
  return routing.roleId === undefined ? {} : { roleId: routing.roleId };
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

async function loadRoutingContext(deps: T3ServiceDeps): Promise<RoutingContext> {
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
  return { roles, cards, router };
}

async function routeTask(
  deps: T3ServiceDeps,
  task: RoutableTask,
  settings: RoleRoutingSettings,
  context: RoutingContext,
): Promise<TaskRoleRouting> {
  try {
    const decision = await decideTaskRole({
      task: { projectId: task.projectId, labels: task.labels ?? [] },
      settings,
      roles: context.cards,
      askModel: askModelFor(deps, task, context.router),
    });
    const role = context.roles.find((candidate) => candidate.slug === decision.roleSlug);
    if (!role) {
      throw new Error(`routed role "${decision.roleSlug}" is not available to this organisation`);
    }
    return { roleId: role.templateId, comment: routingComment(describeDecision(decision)) };
  } catch (error: unknown) {
    return failedRouting(error);
  }
}

function askModelFor(deps: T3ServiceDeps, task: RoutableTask, router: RoutingContext["router"]): AskModel {
  if (router.status !== "ready") {
    return () => Promise.resolve({ ok: false as const, reason: router.reason });
  }
  return createRoleModelAsker({
    config: router.config,
    task: {
      projectId: task.projectId,
      labels: task.labels ?? [],
      title: task.title,
      description: task.description ?? "",
    },
    ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
  });
}

function failedRouting(error: unknown): TaskRoleRouting {
  const failure = error instanceof Error ? error.message : "unknown error";
  console.warn("role routing failed; creating the task without a role", { error });
  return { comment: routingComment(`Role routing failed: ${failure}. The task has no role.`) };
}

function routingComment(body: string): TaskRoleRouting["comment"] {
  return { author: ROLE_ROUTER_COMMENT_AUTHOR, authorType: "agent", body };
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
