import type { AgentRun, AgentRunState, Task } from "@bitig/core";

/** Task statuses after which a child task no longer keeps its umbrella session waiting (#BIT-141). */
export const FINISHED_TASK_STATUSES: ReadonlySet<Task["status"]> = new Set<Task["status"]>(["done", "archived"]);

/** Child run states that end the umbrella session's wait without the child task being done (#BIT-141). */
export const ENDED_CHILD_RUN_STATES: ReadonlySet<AgentRunState> = new Set<AgentRunState>(["failed", "stopped"]);

/**
 * Whether a child's session ended its turn (`finished`) while the task is still open. The agent
 * is usually waiting on a person (a question in a comment), so the batch treats it like
 * `needsHuman` instead of waiting on it forever.
 */
export function childPausedMidTask(task: Task, run: AgentRun | null | undefined): boolean {
  return run?.state === "finished" && !FINISHED_TASK_STATUSES.has(task.status);
}
