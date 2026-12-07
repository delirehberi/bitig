import {
  type AgentRun,
  type AgentRunChild,
  type Checkpoint,
  findOutOfBoundsPaths,
  type StorageProvider,
  type T3GitMetadata,
  type T3SubagentBatchHandbackChildItem,
  type Task,
} from "@bitig/core";
import { omitFalsy, omitUndefined } from "../records";
import { type AgentRunChildEndState, FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";
import { labelTask } from "./umbrella-parent";

/** When the last child of a batch finished; never while one is still open. */
function batchEndMs(batch: readonly AgentRunChild[]): number {
  if (batch.some((child) => !child.finishedAt)) return Infinity;
  return Math.max(...batch.map((child) => Date.parse(child.finishedAt ?? "")).filter(Number.isFinite));
}

function startsNewBatch(batch: readonly AgentRunChild[], child: AgentRunChild): boolean {
  if (batch.length === 0) return false;
  if (!child.mergedAt && batch.every((existing) => existing.mergedAt)) return true;
  const endMs = batchEndMs(batch);
  return Number.isFinite(endMs) && Date.parse(child.startedAt) > endMs;
}

/** The children of the umbrella's latest batch: unmerged ones when there are any, else all of them. */
export function selectCurrentBatchChildren(allChildren: readonly AgentRunChild[]): AgentRunChild[] {
  const unmerged = allChildren.filter((child) => !child.mergedAt);
  const candidates = unmerged.length > 0 ? unmerged : [...allChildren];
  let batch: AgentRunChild[] = [];
  for (const child of candidates.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))) {
    if (startsNewBatch(batch, child)) batch = [];
    batch.push(child);
  }
  return batch;
}

function handbackState(row: AgentRunChild, child: Task, run: AgentRun | undefined): AgentRunChildEndState {
  if (FINISHED_TASK_STATUSES.has(child.status)) return "done";
  if (row.state === "needs_human" || child.needsHuman) return "needs_human";
  return row.state === "failed" || run?.state === "failed" ? "failed" : "stopped";
}

function handbackStopReason(
  state: AgentRunChildEndState,
  child: Task,
  explicitStopReason: string | undefined,
): string | undefined {
  if (state === "done") return undefined;
  if (explicitStopReason) return explicitStopReason;
  return state === "needs_human" ? child.needsHuman : undefined;
}

/** The run's git metadata, with the branch and commit recorded on the child row when it has them. */
function handbackGitMetadata(row: AgentRunChild, run: Partial<AgentRun> = {}): T3GitMetadata | undefined {
  const { branch, headSha, worktreePath, dirty, uncommittedChanges, changedPaths, diffStat, pullRequestUrls } = run;
  const metadata = {
    ...omitUndefined({
      branch,
      headSha,
      worktreePath,
      dirty,
      uncommittedChanges,
      changedPaths,
      diffStat,
      pullRequestUrls,
    }),
    ...omitUndefined({ branch: row.branch, headSha: row.headSha }),
  };
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

export async function buildBatchChildHandbackItem(
  deps: T3ServiceDeps,
  childRow: AgentRunChild,
  explicitStopReason: string | undefined,
): Promise<T3SubagentBatchHandbackChildItem | undefined> {
  const child = await deps.storage.getTask(childRow.childTaskId);
  if (!child) return undefined;
  const [childLabel, checkpoint, comments, childRun, childProfile] = await Promise.all([
    labelTask(deps.storage, child),
    latestCheckpoint(deps.storage, child.id),
    deps.storage.getComments(child.id),
    deps.store.getAgentRunByTaskId(child.id),
    deps.store.getTaskRunProfile(child.id),
  ]);
  const finalComment = comments.findLast(
    (comment) => comment.authorType === "agent" && comment.author !== T3_BITIG_COMMENT_AUTHOR,
  );
  const declaredTouches = childProfile?.touches;
  const outOfBoundsPaths = findOutOfBoundsPaths(declaredTouches, [
    ...(childRun?.changedPaths ?? []),
    ...(checkpoint?.stateSnapshot.modifiedArtifacts ?? []),
  ]);
  const state = handbackState(childRow, child, childRun);
  return {
    childLabel,
    child,
    state,
    ...omitFalsy({
      checkpoint,
      finalComment,
      gitMetadata: handbackGitMetadata(childRow, childRun),
      stopReason: handbackStopReason(state, child, explicitStopReason),
      declaredTouches: declaredTouches?.length ? declaredTouches : undefined,
      outOfBoundsPaths: outOfBoundsPaths.length > 0 ? outOfBoundsPaths : undefined,
    }),
  };
}

/** The child's latest checkpoint: checkpoints are ordered by step index, so the last is the latest step. */
export async function latestCheckpoint(storage: StorageProvider, taskId: string): Promise<Checkpoint | undefined> {
  return (await storage.getCheckpoints(taskId)).at(-1);
}

/**
 * Ensures any legacy `waitingForTaskId` on `parentRun` is mirrored into `agent_run_children` so
 * existing single-child umbrella waits and multi-child batch waits share one codepath (#BIT-189).
 */
export async function ensureParentChildRows(
  deps: T3ServiceDeps,
  parentRun: AgentRun,
  now: number,
): Promise<AgentRunChild[]> {
  let children = await deps.store.listAgentRunChildren(parentRun.taskId);
  if (parentRun.waitingForTaskId && !children.some((c) => c.childTaskId === parentRun.waitingForTaskId)) {
    await deps.store.addAgentRunChild({
      parentTaskId: parentRun.taskId,
      childTaskId: parentRun.waitingForTaskId,
      state: "running",
      startedAt: now,
    });
    children = await deps.store.listAgentRunChildren(parentRun.taskId);
  }
  return children;
}
