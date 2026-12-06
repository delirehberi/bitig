import {
  type AgentRun,
  type AgentRunChild,
  type AgentRunChildState,
  findOutOfBoundsPaths,
  type T3GitMetadata,
  type T3SubagentBatchHandbackChildItem,
} from "@bitig/core";
import { FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-forward";
import type { T3ServiceDeps } from "./deps";
import { latestCheckpoint } from "./runs-live";
import { labelTask } from "./umbrella-parent";

export function selectCurrentBatchChildren(allChildren: readonly AgentRunChild[]): AgentRunChild[] {
  if (allChildren.length <= 1) return [...allChildren];
  const unmerged = allChildren.filter((child) => !child.mergedAt);
  const candidates = unmerged.length > 0 ? unmerged : allChildren;
  if (candidates.length <= 1) return [...candidates];
  const sorted = [...candidates].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const batches: AgentRunChild[][] = [];
  let currentBatch: AgentRunChild[] = [];
  let maxFinishedMs = -Infinity;

  for (const child of sorted) {
    const startedMs = Date.parse(child.startedAt);
    const currentBatchAllMerged =
      currentBatch.length > 0 && currentBatch.every((existing) => Boolean(existing.mergedAt));
    if (
      currentBatch.length > 0 &&
      ((currentBatchAllMerged && !child.mergedAt) ||
        (Number.isFinite(maxFinishedMs) && startedMs > maxFinishedMs))
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      maxFinishedMs = -Infinity;
    }
    currentBatch.push(child);
    if (child.finishedAt) {
      const finMs = Date.parse(child.finishedAt);
      if (Number.isFinite(finMs) && finMs > maxFinishedMs) {
        maxFinishedMs = finMs;
      }
    } else {
      maxFinishedMs = Infinity;
    }
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }
  return batches.at(-1) ?? [...candidates];
}

export type AgentRunChildEndState = Exclude<AgentRunChildState, "running">;

export async function buildBatchChildHandbackItem(
  deps: T3ServiceDeps,
  childRow: AgentRunChild,
  stopReasonByChildId?: ReadonlyMap<string, string>,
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
  const gitMetadata: T3GitMetadata = {
    ...(childRow.branch !== undefined
      ? { branch: childRow.branch }
      : childRun?.branch !== undefined
        ? { branch: childRun.branch }
        : {}),
    ...(childRow.headSha !== undefined
      ? { headSha: childRow.headSha }
      : childRun?.headSha !== undefined
        ? { headSha: childRun.headSha }
        : {}),
    ...(childRun?.worktreePath !== undefined ? { worktreePath: childRun.worktreePath } : {}),
    ...(childRun?.dirty !== undefined ? { dirty: childRun.dirty } : {}),
    ...(childRun?.uncommittedChanges !== undefined ? { uncommittedChanges: childRun.uncommittedChanges } : {}),
    ...(childRun?.changedPaths !== undefined ? { changedPaths: childRun.changedPaths } : {}),
    ...(childRun?.diffStat !== undefined ? { diffStat: childRun.diffStat } : {}),
    ...(childRun?.pullRequestUrls !== undefined ? { pullRequestUrls: childRun.pullRequestUrls } : {}),
  };
  const hasGitMetadata = Object.keys(gitMetadata).length > 0;
  const actualPaths = [
    ...(childRun?.changedPaths ?? []),
    ...(checkpoint?.stateSnapshot.modifiedArtifacts ?? []),
  ];
  const outOfBoundsPaths = findOutOfBoundsPaths(childProfile?.touches, actualPaths);

  let state: AgentRunChildEndState;
  if (FINISHED_TASK_STATUSES.has(child.status)) {
    state = "done";
  } else if (childRow.state === "needs_human" || Boolean(child.needsHuman)) {
    state = "needs_human";
  } else if (childRow.state === "failed" || childRun?.state === "failed") {
    state = "failed";
  } else {
    state = "stopped";
  }

  const explicitReason = stopReasonByChildId?.get(child.id);
  const stopReason =
    state === "done"
      ? undefined
      : explicitReason ?? (state === "needs_human" && child.needsHuman ? child.needsHuman : undefined);

  return {
    childLabel,
    child,
    state,
    ...(checkpoint ? { checkpoint } : {}),
    ...(finalComment ? { finalComment } : {}),
    ...(hasGitMetadata ? { gitMetadata } : {}),
    ...(stopReason ? { stopReason } : {}),
    ...(childProfile?.touches && childProfile.touches.length > 0
      ? { declaredTouches: childProfile.touches }
      : {}),
    ...(outOfBoundsPaths.length > 0 ? { outOfBoundsPaths } : {}),
  };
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
  if (
    parentRun.waitingForTaskId &&
    !children.some((c) => c.childTaskId === parentRun.waitingForTaskId)
  ) {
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
