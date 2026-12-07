/**
 * The rules for starting or completing a task, shared by MCP, the REST API, the CLI and the web
 * app: a task waiting on unfinished dependencies is refused, and so (for agents) is a task a
 * person has not approved. Agents can never override; a person can, and the override is logged.
 */
import type { OperationOptions, StorageProvider } from "../storage/provider";
import { blockingTasks } from "./dependencies";
import { ValidationError } from "./errors";
import { withTaskCodes } from "./ticket-codes";
import type { Task, TaskStatus } from "./types";

/** Statuses a task can only move to once every dependency is finished (and, for agents, once approved). */
const GATED_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["in_progress", "done"]);

export const AWAITING_APPROVAL_MESSAGE =
  "Task is awaiting human approval. A person must approve it in Bitig before it can be started or completed.";

/** The `params` key of a blocked-task issue that lists the blockers, so clients can offer an override. */
const BLOCKED_BY_PARAM = "blockedBy";

export interface StatusChangeOptions {
  readonly signal?: OperationOptions["signal"] | undefined;
  /** Refuse while the task awaits a person's approval. Set for agents. */
  readonly requireApproval?: boolean;
  /** A person confirmed the change despite unfinished dependencies. Never set for agents. */
  readonly overrideBlocked?: boolean;
  /** Dependencies the same change sets, checked in place of the stored ones; `null` clears them. */
  readonly dependsOn?: readonly string[] | null | undefined;
}

/** How a blocker is named to people: its ticket code, or its ID when it has none. */
function blockerLabel(task: Task & { readonly code?: string }): string {
  return task.code ?? task.id;
}

/** The unfinished tasks `task` depends on, with their ticket codes, in `dependsOn` order. */
export async function findBlockingTasks(
  storage: StorageProvider,
  task: Pick<Task, "dependsOn">,
  opts?: OperationOptions,
): Promise<(Task & { readonly code?: string })[]> {
  const ids = task.dependsOn ?? [];
  if (ids.length === 0) return [];
  const loaded = await Promise.all(ids.map((id) => storage.getTask(id, opts)));
  const byId = new Map(loaded.filter((t) => t !== null).map((t) => [t.id, t]));
  const blockers = blockingTasks(task, byId);
  if (blockers.length === 0) return [];
  return withTaskCodes(blockers, await storage.getProjects(opts));
}

/** The `ValidationError` for a status change refused because of unfinished dependencies. */
export function blockedTaskError(context: string, blockedBy: readonly string[], status: TaskStatus): ValidationError {
  const verb = status === "done" ? "completed" : "started";
  return new ValidationError(context, [
    {
      code: "custom",
      path: ["status"],
      message: `Task is blocked by unfinished dependencies: ${blockedBy.join(", ")}. It cannot be ${verb} until they are done or archived.`,
      input: status,
      params: { [BLOCKED_BY_PARAM]: [...blockedBy] },
    },
  ]);
}

/**
 * The blockers named by a `blockedTaskError`, or `undefined` for any other error. Survives the
 * REST round trip, since `ApiStorage` rebuilds validation errors from the response's issues.
 */
export function blockedByFromError(err: unknown): string[] | undefined {
  if (!(err instanceof ValidationError)) return undefined;
  for (const issue of err.issues) {
    if (issue.code !== "custom") continue;
    const value: unknown = issue.params?.[BLOCKED_BY_PARAM];
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value;
  }
  return undefined;
}

/**
 * Checks moving task `id` to `status` before the caller writes it. Rejects with a
 * `ValidationError` when an agent's task awaits approval (`requireApproval`), or when unfinished
 * dependencies block it and nobody overrode them. Resolves to the blockers that were overridden,
 * which the caller passes on as `overrideBlockedBy`; empty when nothing blocks the change.
 * Leaving a status, keeping it, or an unknown ID (left for storage to report) is never refused.
 */
interface StatusChangeInput {
  readonly storage: StorageProvider;
  readonly id: string;
  readonly status: TaskStatus;
  readonly context: string;
  readonly opts?: StatusChangeOptions | undefined;
}

function statusDependencies(task: Task, opts?: StatusChangeOptions): Pick<Task, "dependsOn"> {
  return opts?.dependsOn === undefined ? task : { dependsOn: [...(opts.dependsOn ?? [])] };
}

function assertApproved(task: Task, context: string, opts?: StatusChangeOptions): void {
  if (opts?.requireApproval !== true || task.pendingApproval !== true) return;
  throw new ValidationError(context, [{ code: "custom", path: ["status"], message: AWAITING_APPROVAL_MESSAGE }]);
}

export async function checkStatusChange(
  { storage, id, status, context, opts }: StatusChangeInput,
): Promise<string[]> {
  if (!GATED_STATUSES.has(status)) return [];
  const readOpts = opts?.signal === undefined ? undefined : { signal: opts.signal };
  const task = await storage.getTask(id, readOpts);
  if (task === null || task.status === status) return [];
  assertApproved(task, context, opts);
  const dependencies = statusDependencies(task, opts);
  const blockedBy = (await findBlockingTasks(storage, dependencies, readOpts)).map(blockerLabel);
  if (blockedBy.length > 0 && opts?.overrideBlocked !== true) throw blockedTaskError(context, blockedBy, status);
  return blockedBy;
}

/**
 * Checks creating a task straight into `status` with `dependsOn`: refused while any dependency
 * is unfinished. There is no override at creation; create the task, then start it with one.
 */
export async function checkNewTaskStatus(
  storage: StorageProvider,
  input: { readonly status?: TaskStatus | undefined; readonly dependsOn?: readonly string[] | undefined },
  context: string,
  opts?: Pick<StatusChangeOptions, "signal">,
): Promise<void> {
  if (input.status === undefined || !GATED_STATUSES.has(input.status) || input.dependsOn === undefined) return;
  const readOpts = opts?.signal === undefined ? undefined : { signal: opts.signal };
  const blockedBy = (await findBlockingTasks(storage, { dependsOn: [...input.dependsOn] }, readOpts)).map(blockerLabel);
  if (blockedBy.length > 0) throw blockedTaskError(context, blockedBy, input.status);
}
