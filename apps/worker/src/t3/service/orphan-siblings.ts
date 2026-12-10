import {
  type AgentRun,
  isActiveAgentRunState,
  type Project,
  type T3GitMetadata,
  type T3ThreadListItem,
  type Task,
  taskCode,
} from "@bitig/core";
import { titleLooksLikeSameTaskHelper } from "./orchestration-integrity";

/** What the classifier needs to know about the tracked work on the organisation's hosts (#BIT-439). */
export interface OrphanSiblingContext {
  readonly runs: readonly AgentRun[];
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly projectsById: ReadonlyMap<string, Project>;
}

/** Whether the thread shares the run's git worktree, or its branch when the worktree is not reported. */
function sharesWorkspace(run: AgentRun, git: T3GitMetadata): boolean {
  if (run.worktreePath && git.worktreePath === run.worktreePath) return true;
  return Boolean(run.branch) && git.branch === run.branch;
}

/** The task of the active tracked run on the same host that this untracked thread is a sibling of. */
function siblingTaskIdOfRun(
  run: AgentRun,
  thread: T3ThreadListItem,
  context: OrphanSiblingContext,
): string | undefined {
  if (!isActiveAgentRunState(run.state) || !thread.gitMetadata) return undefined;
  if (!sharesWorkspace(run, thread.gitMetadata)) return undefined;
  const task = context.tasksById.get(run.taskId);
  if (!task) return undefined;
  const code = taskCode(task, context.projectsById.get(task.projectId));
  if (!code || !titleLooksLikeSameTaskHelper(thread.title, code)) return undefined;
  return task.id;
}

/**
 * The tracked task whose run this untracked live thread is an orphan sibling of, or `undefined`
 * when the thread is not one. A thread is an orphan sibling when it runs on the same host as an
 * active tracked run, shares that run's worktree (or branch), and its title carries the task's
 * code or a "continue" pattern (#BIT-439). Callers exclude tracked threads before asking.
 */
export function findOrphanSiblingTaskId(
  hostId: string,
  thread: T3ThreadListItem,
  context: OrphanSiblingContext,
): string | undefined {
  for (const run of context.runs) {
    if (run.hostId !== hostId) continue;
    const taskId = siblingTaskIdOfRun(run, thread, context);
    if (taskId) return taskId;
  }
  return undefined;
}
