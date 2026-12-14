import type { AgentRun } from "@bitig/core";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";
import { hasWaitingChildren } from "./umbrella-missing-git";

/**
 * Asks for a person when an umbrella's run just failed while children still wait to be started
 * (#BIT-459). Runs after provider failover declined the run, so nothing else would resume it.
 */
export async function flagFailedUmbrella(deps: T3ServiceDeps, run: AgentRun): Promise<void> {
  if (run.state !== "failed") return;
  try {
    // Failover may have just asked for a person itself, so the task is read again.
    const task = await deps.storage.getTask(run.taskId);
    if (!task || task.needsHuman || FINISHED_TASK_STATUSES.has(task.status)) return;
    if (!(await hasWaitingChildren(deps, task))) return;
    const reason = run.endReason ? ` Reason (${run.endReason.category}): ${run.endReason.text}` : "";
    await (deps.automaticStorage ?? deps.storage).updateTask(
      task.id,
      { needsHuman: `Umbrella run failed with waiting children. Fix the cause, then resume the umbrella.${reason}` },
      { actor: T3_BITIG_COMMENT_AUTHOR },
    );
  } catch (error) {
    console.error("flagging a failed umbrella run failed", { taskId: run.taskId, error });
  }
}
