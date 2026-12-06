import type { AgentRun, AgentRunChild, AgentRunChildState, AgentRunState, Task } from "@bitig/core";
import { publishRunChild, type T3ServiceDeps } from "./deps";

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

export type AgentRunChildEndState = Exclude<AgentRunChildState, "running">;

/** How a child ended, or `undefined` while its task is open and its session has not ended. */
export function endedChildState(task: Task, run: AgentRun | null | undefined): AgentRunChildEndState | undefined {
  if (FINISHED_TASK_STATUSES.has(task.status)) return "done";
  if (task.needsHuman || childPausedMidTask(task, run)) return "needs_human";
  if (!run || !ENDED_CHILD_RUN_STATES.has(run.state)) return undefined;
  return run.state === "failed" ? "failed" : "stopped";
}

/** Ends a running child row with the branch and commit of its run, unless another caller already did. */
export async function claimChildEnd(
  deps: T3ServiceDeps,
  row: Pick<AgentRunChild, "parentTaskId" | "childTaskId">,
  end: { readonly state: AgentRunChildEndState; readonly run?: AgentRun | undefined; readonly now: number },
): Promise<void> {
  const claimed = await deps.store.claimAgentRunChild(row.parentTaskId, row.childTaskId, {
    state: end.state,
    branch: end.run?.branch,
    headSha: end.run?.headSha,
    now: end.now,
  });
  await publishRunChild(deps, claimed);
}
