import {
  type AgentRun,
  defaultIdGenerator,
  isActiveAgentRunState,
  type Project,
  type T3ThreadListItem,
  type Task,
  taskCode,
} from "@bitig/core";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { compositeThreadKey, currentTime, publishRun, type T3ServiceDeps } from "./deps";
import { persistLiveGitMetadata } from "./git-metadata";
import type { LiveHosts } from "./live-hosts";
import { titleLooksLikeSameTaskHelper } from "./orchestration-integrity";
import { listedThreadState } from "./thread-state";
import { syncParentWaitingSubagentState } from "./umbrella-parent";

/** Substring in needsHuman so repeat reconciles stay idempotent (#BIT-440). */
export const UNTRACKED_UMBRELLA_CHILD_MARKER = "untracked umbrella child";

export interface UntrackedChildScope {
  readonly runs: readonly AgentRun[];
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly hosts: LiveHosts;
}

interface UntrackedChild {
  readonly umbrellaRun: AgentRun;
  readonly child: Task;
  readonly code: string;
  readonly thread: T3ThreadListItem;
}

/** A child launched from the umbrella's worktree sits in its own checkout; sharing the umbrella's one is a sibling (#BIT-439). */
function hasOwnCheckout(umbrellaRun: AgentRun, thread: T3ThreadListItem): boolean {
  const git = thread.gitMetadata;
  if (!git?.worktreePath && !git?.branch) return false;
  if (umbrellaRun.worktreePath && git.worktreePath === umbrellaRun.worktreePath) return false;
  return !umbrellaRun.branch || git.branch !== umbrellaRun.branch;
}

function childCode(child: Task, projectsById: ReadonlyMap<string, Project>): string | undefined {
  return taskCode(child, projectsById.get(child.projectId));
}

/** Live threads on the umbrella's host that look like a child's session but have no run row (#BIT-440). */
function findUntrackedChildren(scope: UntrackedChildScope): UntrackedChild[] {
  const tracked = new Set(scope.runs.map((run) => compositeThreadKey(run.hostId, run.threadId)));
  const tasksWithRun = new Set(scope.runs.filter((run) => isActiveAgentRunState(run.state)).map((run) => run.taskId));
  const found: UntrackedChild[] = [];
  for (const umbrellaRun of scope.runs) {
    const host = umbrellaRun.hostId ? scope.hosts.byId.get(umbrellaRun.hostId) : undefined;
    if (!host || !isActiveAgentRunState(umbrellaRun.state)) continue;
    const children = [...scope.tasksById.values()].filter(
      (task) => task.parentId === umbrellaRun.taskId && !FINISHED_TASK_STATUSES.has(task.status),
    );
    for (const child of children) {
      const code = childCode(child, scope.projectsById);
      if (!code || tasksWithRun.has(child.id)) continue;
      const thread = [...host.threadsById.values()].find(
        (candidate) =>
          !tracked.has(compositeThreadKey(umbrellaRun.hostId, candidate.threadId)) &&
          isActiveAgentRunState(listedThreadState(candidate)) &&
          titleLooksLikeSameTaskHelper(candidate.title, code),
      );
      if (thread) found.push({ umbrellaRun, child, code, thread });
    }
  }
  return found;
}

/** Records the raw-launched thread as the child's tracked run and makes the umbrella wait for it. */
async function attachChild(deps: T3ServiceDeps, found: UntrackedChild, now: number): Promise<void> {
  const { umbrellaRun, child, thread } = found;
  const saved = await deps.store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: child.id,
    hostId: umbrellaRun.hostId,
    t3ProjectId: thread.projectId ?? umbrellaRun.t3ProjectId,
    threadId: thread.threadId,
    link: thread.link,
    state: listedThreadState(thread),
    model: thread.model,
    providerInstanceId: thread.providerInstanceId,
    parentTaskId: umbrellaRun.taskId,
    hierarchyMode: umbrellaRun.hierarchyMode,
    startedAt: now,
    updatedAt: now,
  });
  const run = await persistLiveGitMetadata(deps, saved, thread.gitMetadata, now);
  await deps.store.addAgentRunChild({
    parentTaskId: umbrellaRun.taskId,
    childTaskId: child.id,
    state: "running",
    ...(run.branch ? { branch: run.branch } : {}),
    startedAt: now,
  });
  await publishRun(deps, run);
  await syncParentWaitingSubagentState(deps, umbrellaRun.taskId, now);
  const storage = deps.automaticStorage ?? deps.storage;
  if (child.status === "todo") {
    await storage.updateTask(child.id, { status: "in_progress" }, { actor: T3_BITIG_COMMENT_AUTHOR });
  }
  await storage.addComment({
    taskId: child.id,
    body: `Bitig found this task's T3 thread ${thread.threadId} launched outside \`start_t3_thread\` / \`start_ready_children\` and attached it as a child of the umbrella. Start children through those tools so Bitig tracks them from the first turn.`,
    authorType: "agent",
    author: T3_BITIG_COMMENT_AUTHOR,
  });
}

/** Gates the umbrella on a person when the thread cannot be attached safely. */
async function escalateChild(deps: T3ServiceDeps, found: UntrackedChild, umbrella: Task): Promise<void> {
  if (umbrella.needsHuman?.includes(UNTRACKED_UMBRELLA_CHILD_MARKER)) return;
  const message = `Bitig found an ${UNTRACKED_UMBRELLA_CHILD_MARKER} (${found.code}, thread ${found.thread.threadId}) with no tracked run and no checkout of its own, so it cannot be attached safely. Settle that thread, then start ${found.code} through \`start_t3_thread\` or \`start_ready_children\`, and clear needsHuman.`;
  const storage = deps.automaticStorage ?? deps.storage;
  await storage.updateTask(umbrella.id, { needsHuman: message }, { actor: T3_BITIG_COMMENT_AUTHOR });
  await storage.addComment({
    taskId: umbrella.id,
    body: message,
    authorType: "agent",
    author: T3_BITIG_COMMENT_AUTHOR,
  });
}

/**
 * While an umbrella run is active, a child task's live thread with no `agent_runs` row (a raw T3 launch
 * without Bitig MCP) is attached as a tracked child when it has its own checkout, otherwise the umbrella
 * is set to needsHuman, so it never keeps running in T3 only (#BIT-440). Returns whether any run was attached.
 */
export async function attachOrEscalateUntrackedChildren(
  deps: T3ServiceDeps,
  scope: UntrackedChildScope,
): Promise<boolean> {
  const now = currentTime(deps);
  let attached = false;
  for (const found of findUntrackedChildren(scope)) {
    if (hasOwnCheckout(found.umbrellaRun, found.thread)) {
      await attachChild(deps, found, now);
      attached = true;
      continue;
    }
    const umbrella = scope.tasksById.get(found.umbrellaRun.taskId);
    if (umbrella) await escalateChild(deps, found, umbrella);
  }
  return attached;
}
