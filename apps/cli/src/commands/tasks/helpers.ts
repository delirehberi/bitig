/**
 * Shared helpers for 'bitig tasks' subcommands.
 */
import {
  checklistProgress,
  checkStatusChange,
  resolveProjectRef,
  withTaskCodes,
  type ChecklistItem,
  type Comment,
  type OperationOptions,
  type StorageProvider,
  type Task,
  type TaskLinkSummary,
  type TaskStatus,
} from "@bitig/core";
import { findProjectLink } from "../../project-link";

export const OVERRIDE_BLOCKED_OPTION = "--override-blocked";
export const OVERRIDE_BLOCKED_DESCRIPTION =
  "Start or complete the task although tasks it depends on are unfinished (logged)";
export const DEPENDS_ON_OPTION = "--depends-on <refs>";

/** Comma-separated task IDs or ticket codes, as typed after --depends-on. */
export function splitRefs(raw: string): string[] {
  return raw
    .split(",")
    .map((ref) => ref.trim())
    .filter((ref) => ref !== "");
}

interface StatusChangeCheckInput {
  readonly storage: StorageProvider;
  readonly id: string;
  readonly status: TaskStatus | undefined;
  readonly context: string;
  readonly overrideBlocked?: boolean | undefined;
  readonly dependsOn?: readonly string[] | null | undefined;
}

/**
 * Refuses to start or complete a task with unfinished dependencies unless the person passed
 * --override-blocked, which then records the override in the task's activity.
 */
export async function statusChangeOptions(input: StatusChangeCheckInput): Promise<OperationOptions | undefined> {
  if (input.status === undefined) return undefined;
  const overrideBlockedBy = await checkStatusChange({
    storage: input.storage,
    id: input.id,
    status: input.status,
    context: input.context,
    opts: {
      overrideBlocked: input.overrideBlocked === true,
      dependsOn: input.dependsOn,
    },
  });
  return overrideBlockedBy.length > 0 ? { overrideBlockedBy } : undefined;
}

/** A task's ticket code, or its ID while it has none. */
export function label(task: Task & { readonly code?: string }): string {
  return task.code ?? task.id;
}

export async function withCode(storage: StorageProvider, task: Task): Promise<Task & { readonly code?: string }> {
  const project = await storage.getProject(task.projectId);
  return withTaskCodes([task], project === null ? [] : [project])[0] ?? task;
}

/** `BIT-63 Schema (done)`, one per line, or `(none)`. */
export function formatLinks(tasks: readonly TaskLinkSummary[]): string {
  if (tasks.length === 0) return "(none)";
  return tasks.map((t) => `${t.code ?? t.id} ${t.title} (${t.status})`).join("\n");
}

/** `2/5` for a task with a checklist, empty otherwise. */
export function progressLabel(task: Task): string {
  const { done, total } = checklistProgress(task.checklist);
  return total === 0 ? "" : `${String(done)}/${String(total)}`;
}

export function formatChecklist(checklist: readonly ChecklistItem[] | undefined): string {
  if (checklist === undefined) return "(none)";
  return checklist.map((item, i) => `${item.done ? "[x]" : "[ ]"} ${String(i + 1)}. ${item.text}`).join("\n");
}

export function formatComments(comments: readonly Comment[]): string {
  if (comments.length === 0) return "(none)";
  return comments
    .map(
      (c) =>
        `${c.createdAt}  ${c.author ?? c.authorType}${c.author === undefined ? "" : ` (${c.authorType})`}  ${c.id}\n${c.body}`,
    )
    .join("\n\n");
}

/** Parses a 1-based position as typed on the command line into a 0-based index. */
export function parsePosition(raw: string): number {
  const position = Number(raw);
  if (!Number.isInteger(position) || position < 1) {
    throw new Error(`Invalid position '${raw}': use the item number shown by 'bitig tasks show' (1, 2, ...)`);
  }
  return position - 1;
}

/** An explicit project ID or key, else the linked `.bitig` project. */
export async function resolveProjectId(
  storage: StorageProvider,
  homedir: string,
  explicit?: string,
): Promise<string | undefined> {
  if (explicit !== undefined && explicit.trim() !== "") {
    return resolveProjectRef(storage, explicit);
  }
  const found = findProjectLink(process.cwd(), homedir);
  return found?.projectId;
}
