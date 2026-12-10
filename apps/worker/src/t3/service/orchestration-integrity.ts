import {
  type AgentRun,
  type Project,
  type Task,
  isActiveAgentRunState,
  taskCode,
  type T3ThreadListItem,
} from "@bitig/core";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { compositeThreadKey, type T3ServiceDeps } from "./deps";
import type { LiveHosts } from "./live-hosts";

/** Substring in needsHuman / comments so repeat reconciles stay idempotent (#BIT-438). */
export const UNTRACKED_SAME_TASK_HELPER_MARKER = "untracked T3 helper";

export interface SameTaskHelperMatch {
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string | undefined;
}

/** Whether a thread title looks like a parallel helper for the same Bitig task. */
export function titleLooksLikeSameTaskHelper(title: string | undefined, code: string): boolean {
  const trimmed = title?.trim();
  const ticket = code.trim();
  if (!trimmed || !ticket) return false;
  const upperTitle = trimmed.toUpperCase();
  const upperCode = ticket.toUpperCase();
  if (upperTitle.startsWith(upperCode)) return true;
  if (upperTitle.includes(`#${upperCode}`)) return true;
  return new RegExp(`\\b${escapeRegex(upperCode)}\\s+continue\\b`, "i").test(trimmed);
}

function escapeRegex(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trackedThreadKeys(runs: readonly AgentRun[]): Set<string> {
  return new Set(runs.map((run) => compositeThreadKey(run.hostId, run.threadId)));
}

function hostThreads(hosts: LiveHosts, hostId: string | undefined): Iterable<T3ThreadListItem> {
  if (!hostId) return [];
  const host = hosts.byId.get(hostId);
  return host ? host.threadsById.values() : [];
}

/** Untracked live threads on the run's host whose title matches the task ticket (#BIT-438). */
export function findUntrackedSameTaskHelpers(
  run: AgentRun,
  code: string,
  hosts: LiveHosts,
  runs: readonly AgentRun[],
): SameTaskHelperMatch[] {
  if (!isActiveAgentRunState(run.state) || !run.hostId) return [];
  const tracked = trackedThreadKeys(runs);
  const matches: SameTaskHelperMatch[] = [];
  for (const thread of hostThreads(hosts, run.hostId)) {
    const key = compositeThreadKey(run.hostId, thread.threadId);
    if (key === compositeThreadKey(run.hostId, run.threadId)) continue;
    if (tracked.has(key)) continue;
    if (!titleLooksLikeSameTaskHelper(thread.title, code)) continue;
    matches.push({ hostId: run.hostId, threadId: thread.threadId, title: thread.title });
  }
  return matches;
}

function helperAlreadyFlagged(needsHuman: string | undefined): boolean {
  if (!needsHuman) return false;
  return needsHuman.includes(UNTRACKED_SAME_TASK_HELPER_MARKER);
}

function formatNeedsHumanMessage(code: string, helpers: readonly SameTaskHelperMatch[]): string {
  const titles = helpers
    .map((helper) => helper.title?.trim() ?? helper.threadId)
    .filter((value, index, list) => list.indexOf(value) === index)
    .slice(0, 3);
  const listed = titles.length > 0 ? titles.join(", ") : "another thread on the same host";
  return [
    `Bitig detected an ${UNTRACKED_SAME_TASK_HELPER_MARKER} while ${code} still has a tracked run without Bitig MCP coordination (parallel \`t3_thread_launch\` on the same task/worktree is not allowed).`,
    `Settle or close the untracked thread (${listed}), reattach Bitig MCP to the tracked session, then clear needsHuman.`,
    `For follow-ups use Bitig task replies; for child work use \`start_t3_thread\` / \`start_ready_children\`; for provider or model changes prefer Bitig Continue or a fresh-session reply instead of launching a sibling thread.`,
  ].join(" ");
}

async function flagSameTaskHelper(deps: T3ServiceDeps, task: Task, message: string): Promise<void> {
  const storage = deps.automaticStorage ?? deps.storage;
  await storage.updateTask(task.id, { needsHuman: message }, { actor: T3_BITIG_COMMENT_AUTHOR });
  await storage.addComment({
    taskId: task.id,
    body: message,
    authorType: "agent",
    author: T3_BITIG_COMMENT_AUTHOR,
  });
}

/**
 * When a tracked run is live but an untracked T3 thread looks like a same-task helper, stop silent
 * parallel orchestration by setting needsHuman once (#BIT-438).
 */
export async function refuseSilentSameTaskHelpers(
  deps: T3ServiceDeps,
  input: {
    readonly runs: readonly AgentRun[];
    readonly tasksById: ReadonlyMap<string, Task>;
    readonly projectsById: ReadonlyMap<string, Project>;
    readonly hosts: LiveHosts;
  },
): Promise<void> {
  for (const run of input.runs) {
    if (!isActiveAgentRunState(run.state)) continue;
    const task = input.tasksById.get(run.taskId);
    if (!task || FINISHED_TASK_STATUSES.has(task.status)) continue;
    const code = taskCode(task, input.projectsById.get(task.projectId));
    if (!code) continue;
    const helpers = findUntrackedSameTaskHelpers(run, code, input.hosts, input.runs);
    if (helpers.length === 0) continue;
    if (helperAlreadyFlagged(task.needsHuman)) continue;
    await flagSameTaskHelper(deps, task, formatNeedsHumanMessage(code, helpers));
  }
}
