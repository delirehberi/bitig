import { isTaskBlocked, isTaskFinished } from "../dependencies";
import type { AgentRunChild } from "../run-profile";
import { isActiveAgentRunState, type AgentRun } from "../t3";
import type { Task } from "../types";

export interface UmbrellaProgressSummary {
  readonly total: number;
  readonly running: number;
  readonly merged: number;
  readonly done: number;
  readonly needsHuman: number;
  readonly blocked: number;
  readonly pendingApproval: number;
  readonly inProgress: number;
}

/**
 * Formats umbrella progress for board cards and list rows (#BIT-191), e.g.:
 * - `"2 of 5 running, 1 merged"`
 * - `"2 of 5 running"`
 * - `"0 of 5 running, 3 merged"`
 * - `"0 of 5 running, 2 done"`
 * - `"0 of 5 running"`
 */
export function formatUmbrellaProgress(
  progress: Pick<UmbrellaProgressSummary, "total" | "running" | "merged" | "done">,
): string {
  const base = `${String(progress.running)} of ${String(progress.total)} running`;
  if (progress.merged > 0) {
    return `${base}, ${String(progress.merged)} merged`;
  }
  if (progress.done > 0) {
    return `${base}, ${String(progress.done)} done`;
  }
  return base;
}

/** Run bookkeeping that progress counts are derived from. */
export interface UmbrellaRunLookups {
  readonly taskById: ReadonlyMap<string, Task>;
  readonly runByTaskId: ReadonlyMap<string, AgentRun>;
  readonly runChildByParent: ReadonlyMap<string, ReadonlyMap<string, AgentRunChild>>;
}

/** An unfinished child is running when its run is active, or its row says so and no run is recorded. */
function hasActiveRun(child: Task, run: AgentRun | undefined, row: AgentRunChild | undefined): boolean {
  if (isTaskFinished(child)) return false;
  if (run === undefined) return row?.state === "running";
  return isActiveAgentRunState(run.state);
}

function isMergedRow(row: AgentRunChild | undefined): boolean {
  return Boolean(row?.mergedAt ?? row?.mergedSha);
}

export function computeProgressForChildren(
  parentTaskId: string,
  children: readonly Task[],
  { taskById, runByTaskId, runChildByParent }: UmbrellaRunLookups,
): UmbrellaProgressSummary {
  const childRows = runChildByParent.get(parentTaskId);
  const count = (matches: (child: Task, row: AgentRunChild | undefined) => boolean): number =>
    children.filter((child) => matches(child, childRows?.get(child.id))).length;
  const countOpen = (matches: (child: Task) => boolean): number =>
    count((child) => !isTaskFinished(child) && matches(child));

  return {
    total: children.length,
    running: count((child, row) => hasActiveRun(child, runByTaskId.get(child.id), row)),
    merged: count((_child, row) => isMergedRow(row)),
    done: count((child, row) => isTaskFinished(child) || row?.state === "done" || isMergedRow(row)),
    needsHuman: countOpen((child) => child.needsHuman !== undefined),
    blocked: countOpen((child) => isTaskBlocked(child, taskById)),
    pendingApproval: countOpen((child) => child.pendingApproval === true),
    inProgress: count((child) => child.status === "in_progress"),
  };
}
