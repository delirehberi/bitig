/** Saving a task run's timeline milestones (#BIT-285). */
import {
  NotFoundError,
  ReportChecksInputSchema,
  ValidationError,
  isRunEndState,
  resolveTaskRef,
  type AgentRun,
  type ReportChecksInput,
  type RunMilestone,
  type RunMilestoneDetail,
} from "@bitig/core";
import type { T3ServiceDeps } from "./service";

type MilestoneDeps = Pick<T3ServiceDeps, "store" | "storage" | "publishRealtime" | "now">;

const SUMMARY_CHANGED_PATHS_MAX = 50;

async function saveMilestone(deps: MilestoneDeps, run: AgentRun, detail: RunMilestoneDetail): Promise<RunMilestone> {
  const milestone = await deps.store.milestones.save({ run, detail, now: deps.now?.() ?? Date.now() });
  await deps.publishRealtime?.({ type: "run_milestone.saved", milestone }).catch((error: unknown) => {
    console.warn("Could not publish a run milestone", error);
  });
  return milestone;
}

/**
 * Records milestones observed while a task changes. Does nothing without a run in progress, and a
 * failure is only logged: the change it describes has already been saved.
 */
export async function recordRunMilestones(
  deps: MilestoneDeps,
  taskId: string,
  details: readonly RunMilestoneDetail[],
): Promise<void> {
  if (details.length === 0) return;
  try {
    const run = await deps.store.getAgentRunByTaskId(taskId);
    if (!run || isRunEndState(run.state)) return;
    for (const detail of details) await saveMilestone(deps, run, detail);
  } catch (error) {
    console.error("recording run milestones failed", { taskId, error });
  }
}

/** The final result of a check command, reported by the agent (`report_checks`). */
export async function reportRunChecks(
  deps: MilestoneDeps,
  input: ReportChecksInput,
  signal?: AbortSignal,
): Promise<RunMilestone> {
  const { task, ...result } = ReportChecksInputSchema.parse(input);
  const options = signal ? { signal } : {};
  // The scoped storage enforces organisation access before the unscoped run table is read.
  const taskId = await resolveTaskRef(deps.storage, task, options);
  if (!(await deps.storage.getTask(taskId, options))) throw new NotFoundError("task", task);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run) {
    throw new ValidationError("report_checks", [
      {
        code: "custom",
        path: ["task"],
        input: task,
        message: "This task has no recorded T3 run; the result was not saved.",
      },
    ]);
  }
  signal?.throwIfAborted();
  return saveMilestone(deps, run, { kind: "checks_result", ...result });
}

/** Time the run took: T3's own timing when reported, else Bitig's record of its start and last update. */
function runElapsedMs(run: AgentRun): number {
  return run.elapsedMs ?? Math.max(0, Date.parse(run.updatedAt) - Date.parse(run.startedAt));
}

/** The end-of-run summary, from the run's timing and the git metadata its session reported. */
function buildRunSummary(run: AgentRun): RunMilestoneDetail | undefined {
  if (!isRunEndState(run.state)) return undefined;
  return {
    kind: "run_summary",
    state: run.state,
    elapsedMs: runElapsedMs(run),
    ...(run.diffStat ? { diffStat: run.diffStat } : {}),
    ...(run.changedPaths ? { changedPaths: run.changedPaths.slice(0, SUMMARY_CHANGED_PATHS_MAX) } : {}),
    ...(run.branch ? { branch: run.branch } : {}),
    ...(run.headSha ? { headSha: run.headSha } : {}),
    ...(run.pullRequestUrls ? { pullRequestUrls: run.pullRequestUrls } : {}),
  };
}

/** Keeps an ended role-assigned run's role, task labels, outcome and time for the metrics (#BIT-241). */
async function recordRunOutcome(deps: MilestoneDeps, run: AgentRun): Promise<void> {
  if (!run.roleId || !isRunEndState(run.state)) return;
  const task = await deps.storage.getTask(run.taskId);
  if (!task) return;
  await deps.store.runOutcomes.record({
    runId: run.id,
    taskId: run.taskId,
    roleId: run.roleId,
    roleTemplateVersion: run.roleTemplateVersion ?? null,
    labels: task.labels ?? [],
    outcome: run.state,
    elapsedMs: runElapsedMs(run),
    endedAt: deps.now?.() ?? Date.now(),
  });
}

/**
 * Writes or refreshes the summary of an ended run; a no-op while it runs. Called again when timing
 * or git metadata arrive after the end. A failure is only logged: the run's state is already saved.
 */
export async function recordRunSummary(deps: MilestoneDeps, run: AgentRun): Promise<void> {
  const detail = buildRunSummary(run);
  if (!detail) return;
  try {
    await saveMilestone(deps, run, detail);
    await recordRunOutcome(deps, run);
  } catch (error) {
    console.error("recording a run summary failed", { taskId: run.taskId, error });
  }
}

/** A task's milestones, oldest first, after checking the caller can see the task. */
export async function listTaskRunMilestones(
  deps: Pick<T3ServiceDeps, "store" | "storage">,
  taskRef: string,
): Promise<RunMilestone[]> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  if (!(await deps.storage.getTask(taskId))) throw new NotFoundError("task", taskRef);
  return deps.store.milestones.listByTask(taskId);
}
