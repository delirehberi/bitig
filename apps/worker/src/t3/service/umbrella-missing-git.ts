import { type AgentRun, isActiveAgentRunState, type Task } from "@bitig/core";
import { recordRunMilestones } from "../run-milestones";
import { handBackNeedsHumanChildTask } from "./child-handback";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";
import { listChildTasks } from "./umbrella-child-tasks";
import { loadUmbrellaData } from "./umbrella-data";

function missingGitFields(run: AgentRun): string[] {
  const missing: string[] = (["branch", "headSha", "worktreePath"] as const).filter((field) => !run[field]?.trim());
  if (run.dirty !== false || run.uncommittedChanges === true) missing.push("dirty: false");
  return missing;
}

/** Whether a child of the umbrella is unfinished and has no session working on it. */
export async function hasWaitingChildren(deps: T3ServiceDeps, umbrella: Task): Promise<boolean> {
  const data = await loadUmbrellaData(deps, umbrella, {});
  return listChildTasks(data).some((child) => {
    if (FINISHED_TASK_STATUSES.has(child.status)) return false;
    const childRun = data.runByTaskId.get(child.id);
    return !childRun || !isActiveAgentRunState(childRun.state);
  });
}

/** Surface an idle umbrella that cannot start its remaining children, after live Git facts are saved. */
export async function flagUmbrellaMissingGit(
  deps: T3ServiceDeps,
  run: AgentRun,
  task: Task | undefined,
): Promise<Task | undefined> {
  if (run.state !== "finished" || run.pauseRequested || !task || task.needsHuman) return task;
  if (FINISHED_TASK_STATUSES.has(task.status)) return task;
  const missing = missingGitFields(run);
  if (missing.length === 0) return task;
  if (!(await hasWaitingChildren(deps, task))) return task;

  const question = `Umbrella run finished with waiting children but without clean git metadata (${missing.join(", ")}). Resume the umbrella, commit any tracked changes, and call report_t3_git_metadata with branch, headSha, worktreePath and dirty: false before starting children.`;
  const updated = await (deps.automaticStorage ?? deps.storage).updateTask(
    task.id,
    { needsHuman: question },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  await recordRunMilestones(deps, task.id, [{ kind: "question", question }]);
  await handBackNeedsHumanChildTask(deps, task.id);
  return updated;
}
