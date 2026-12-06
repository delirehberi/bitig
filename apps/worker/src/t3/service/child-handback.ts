import {
  type AgentRun,
  buildT3SubagentBatchHandbackComment,
  buildT3SubagentBatchHandbackPrompt,
  compareTasks,
  isActiveAgentRunState,
  type T3SubagentBatchHandbackChildItem,
} from "@bitig/core";
import { ignoreMissingT3Table } from "../provider-availability";
import {
  buildBatchChildHandbackItem,
  ensureParentChildRows,
  selectCurrentBatchChildren,
} from "./child-batch";
import { reconcileUmbrellaAfterChildNeedsHumanResolved } from "./child-needs-human";
import {
  type AgentRunChildEndState,
  childPausedMidTask,
  ENDED_CHILD_RUN_STATES,
  FINISHED_TASK_STATUSES,
} from "./child-state";
import { createActiveT3McpClient } from "./connection";
import { publishRun, publishRunChild, type T3ServiceDeps } from "./deps";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { labelTask, syncParentWaitingSubagentState } from "./umbrella-parent";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";

/**
 * Transitions `childTaskId` to `endState` in `agent_run_children` (and reconciles any siblings
 * whose tasks have already finished or whose sessions have ended), then checks whether every
 * running child of `parentTaskId` has ended (#BIT-189).
 *
 * - While any sibling is still `running`, the umbrella session stays in `waiting_subagent` (pointing
 *   `waitingForTaskId` at the next running child) and is NOT resumed yet.
 * - Once the last running child of the batch ends, the umbrella's wait is claimed and its T3 thread
 *   is resumed once with a single message summarizing every child in the batch.
 */
export async function transitionChildAndMaybeResumeUmbrella(
  deps: T3ServiceDeps,
  input: {
    parentTaskId: string;
    childTaskId: string;
    endState: AgentRunChildEndState;
    stopReason?: string | undefined;
  },
): Promise<boolean> {
  if (!deps.encryptionKey) return false;
  const now = deps.now ? deps.now() : Date.now();
  const parentRun = await deps.store.getAgentRunByTaskId(input.parentTaskId);
  if (!parentRun) return false;

  const initialChildren = await ensureParentChildRows(deps, parentRun, now);
  if (initialChildren.length === 0) return false;

  // Claim or update the target child row if it is currently running.
  const targetRow = initialChildren.find((c) => c.childTaskId === input.childTaskId);
  if (!targetRow) return false;
  const childRunForGit = await deps.store.getAgentRunByTaskId(input.childTaskId);
  if (
    (input.endState === "failed" || input.endState === "stopped") &&
    childRunForGit &&
    isActiveAgentRunState(childRunForGit.state)
  ) {
    return false;
  }
  if (targetRow.state === "running") {
    const claimedTarget = await deps.store.claimAgentRunChild(input.parentTaskId, input.childTaskId, {
      state: input.endState,
      ...(childRunForGit?.branch !== undefined ? { branch: childRunForGit.branch } : {}),
      ...(childRunForGit?.headSha !== undefined ? { headSha: childRunForGit.headSha } : {}),
      now,
    });
    await publishRunChild(deps, claimedTarget);
  } else if (input.endState === "done" && targetRow.state !== "done") {
    const updatedTarget = await deps.store.updateAgentRunChild(input.parentTaskId, input.childTaskId, {
      state: "done",
      ...(childRunForGit?.branch !== undefined ? { branch: childRunForGit.branch } : {}),
      ...(childRunForGit?.headSha !== undefined ? { headSha: childRunForGit.headSha } : {}),
      finishedAt: now,
      now,
    });
    await publishRunChild(deps, updatedTarget);
  }

  // Reconcile any other running children that have also finished or ended concurrently.
  for (const sibling of initialChildren) {
    if (sibling.childTaskId === input.childTaskId || sibling.state !== "running") continue;
    const [sibTask, sibRun] = await Promise.all([
      deps.storage.getTask(sibling.childTaskId),
      deps.store.getAgentRunByTaskId(sibling.childTaskId),
    ]);
    let sibEndState: AgentRunChildEndState | undefined;
    if (!sibTask || FINISHED_TASK_STATUSES.has(sibTask.status)) {
      sibEndState = "done";
    } else if (sibTask.needsHuman || childPausedMidTask(sibTask, sibRun)) {
      sibEndState = "needs_human";
    } else if (sibRun && ENDED_CHILD_RUN_STATES.has(sibRun.state)) {
      sibEndState = sibRun.state === "failed" ? "failed" : "stopped";
    }
    if (sibEndState) {
      const claimedSibling = await deps.store.claimAgentRunChild(input.parentTaskId, sibling.childTaskId, {
        state: sibEndState,
        ...(sibRun?.branch !== undefined ? { branch: sibRun.branch } : {}),
        ...(sibRun?.headSha !== undefined ? { headSha: sibRun.headSha } : {}),
        now,
      });
      await publishRunChild(deps, claimedSibling);
    }
  }

  const allChildren = await deps.store.listAgentRunChildren(input.parentTaskId);
  const stillRunning = allChildren.filter((c) => c.state === "running");
  if (stillRunning.length > 0) {
    // Keep the umbrella waiting on the remaining running sibling(s).
    await syncParentWaitingSubagentState(deps, input.parentTaskId, now);
    return false;
  }

  const currentParentRun = (await deps.store.getAgentRunByTaskId(input.parentTaskId)) ?? parentRun;
  const parentTask = await deps.storage.getTask(input.parentTaskId);
  if (!parentTask || FINISHED_TASK_STATUSES.has(parentTask.status)) {
    if (currentParentRun.waitingForTaskId) {
      const dropped = await deps.store.claimAgentRunWaitingFor(
        input.parentTaskId,
        currentParentRun.waitingForTaskId,
        { state: "finished", now },
      );
      await publishRun(deps, dropped);
    }
    return false;
  }

  // Claim the umbrella's wait so concurrent endings of the last two children only resume once.
  const waitingChildId = currentParentRun.waitingForTaskId;
  let claimed: AgentRun | undefined;
  if (waitingChildId) {
    claimed = await deps.store.claimAgentRunWaitingFor(input.parentTaskId, waitingChildId, {
      state: "working",
      now,
    });
    if (!claimed) {
      return false;
    }
  } else {
    claimed = await deps.store.updateAgentRunState(input.parentTaskId, { state: "working", now });
    if (!claimed) {
      return false;
    }
  }

  const batchRows = selectCurrentBatchChildren(allChildren);
  const stopReasonByChildId = new Map<string, string>();
  if (input.stopReason) {
    stopReasonByChildId.set(input.childTaskId, input.stopReason);
  }
  const parentLabel = await labelTask(deps.storage, parentTask);
  const childItems: T3SubagentBatchHandbackChildItem[] = [];
  for (const row of batchRows) {
    const item = await buildBatchChildHandbackItem(deps, row, stopReasonByChildId);
    if (item) {
      childItems.push(item);
    }
  }
  if (childItems.length === 0) {
    await publishRun(deps, claimed);
    return false;
  }
  childItems.sort((a, b) => compareTasks(a.child, b.child));

  const batchInput = {
    parentLabel,
    children: childItems,
  };
  const comment = buildT3SubagentBatchHandbackComment(batchInput);
  const prompt = buildT3SubagentBatchHandbackPrompt(batchInput);

  const parentHostId = await resolveOriginatingTaskHostId(deps, input.parentTaskId, claimed);
  try {
    const mcpClient = await createActiveT3McpClient({
      store: deps.store,
      encryptionKey: deps.encryptionKey,
      hostId: parentHostId,
      fetchFn: deps.fetchFn,
      now,
    });
    await mcpClient.sendThreadMessage({ threadId: claimed.threadId, prompt });
  } catch (err) {
    // Restore the child row and waitingForTaskId so a later live-status check retries when T3 reconnects.
    await deps.store.updateAgentRunChild(input.parentTaskId, input.childTaskId, {
      state: "running",
      finishedAt: null,
      now,
    });
    const restored = await deps.store.setAgentRunWaitingFor(input.parentTaskId, {
      childTaskId: input.childTaskId,
      now,
    });
    await publishRun(deps, restored);
    const childLabels = childItems.map((c) => c.childLabel).join(", ");
    throw new Error(`resuming the T3 session of ${parentLabel} after ${childLabels}`, { cause: err });
  }

  await publishRun(deps, claimed);
  await deps.storage.addComment(
    { taskId: parentTask.id, body: comment, authorType: "agent", author: T3_BITIG_COMMENT_AUTHOR },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  return claimed.state === "working";
}

async function listWaitingParentIdsForChild(deps: T3ServiceDeps, childTaskId: string): Promise<string[]> {
  const [parentRows, waitingRuns] = await Promise.all([
    deps.store.listAgentRunParentsForChild(childTaskId),
    deps.store.listAgentRunsWaitingFor(childTaskId),
  ]);
  const parentIds = new Set<string>();
  for (const row of parentRows) {
    parentIds.add(row.parentTaskId);
  }
  for (const run of waitingRuns) {
    parentIds.add(run.taskId);
  }
  return [...parentIds];
}

/**
 * Hands a finished child task back to the umbrella sessions waiting on it (#BIT-141, #BIT-189):
 * transitions the child in `agent_run_children` to `done` and, once every running child in the
 * umbrella's batch has ended, records their results on the umbrella task, sends them to its T3
 * thread, and moves its run back to `working`.
 */
export async function handBackCompletedChildTask(deps: T3ServiceDeps, childTaskId: string): Promise<number> {
  const child = await deps.storage.getTask(childTaskId);
  if (!child || !FINISHED_TASK_STATUSES.has(child.status)) return 0;

  const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(child.id), []);
  if (child.needsHuman !== undefined || parentRows.some((row) => row.state === "needs_human")) {
    try {
      await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, child.id, {
        actor: child.completedBy ?? child.updatedBy ?? T3_BITIG_COMMENT_AUTHOR,
      });
    } catch (error) {
      console.error("reconciling umbrella after completed needsHuman child failed", {
        taskId: child.id,
        error,
      });
    }
  }

  if (!deps.encryptionKey) return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, child.id);
  if (parentIds.length === 0) return 0;

  let resumed = 0;
  for (const parentTaskId of parentIds) {
    const didResume = await transitionChildAndMaybeResumeUmbrella(deps, {
      parentTaskId,
      childTaskId: child.id,
      endState: "done",
    });
    if (didResume) resumed += 1;
  }
  return resumed;
}

/**
 * Marks a child task that set `needsHuman` as ended (`needs_human`) in `agent_run_children` (#BIT-189).
 * Running siblings continue unaffected; once every child of the batch has ended, the umbrella is
 * resumed with all children's results.
 */
export async function handBackNeedsHumanChildTask(deps: T3ServiceDeps, childTaskId: string): Promise<number> {
  if (!deps.encryptionKey) return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, childTaskId);
  if (parentIds.length === 0) return 0;
  const child = await deps.storage.getTask(childTaskId);
  if (!child?.needsHuman) return 0;

  let resumed = 0;
  for (const parentTaskId of parentIds) {
    const didResume = await transitionChildAndMaybeResumeUmbrella(deps, {
      parentTaskId,
      childTaskId: child.id,
      endState: "needs_human",
      stopReason: child.needsHuman,
    });
    if (didResume) resumed += 1;
  }
  return resumed;
}

/**
 * Tells the umbrella sessions waiting on a child task that the child's session failed or stopped
 * before the task was done (#BIT-141, #BIT-189), so they do not wait forever. A child task that is
 * finished after all is handed back as completed instead; one with `needsHuman` set is recorded as
 * `needs_human`.
 */
export async function handBackEndedChildRun(
  deps: T3ServiceDeps,
  childRun: AgentRun,
  stopReason?: string,
): Promise<number> {
  if (!deps.encryptionKey) return 0;
  // Re-read the latest stored run so a child that failed over or paused (`limited`) concurrently is
  // never handed back to its umbrella as failed (#BIT-300).
  const latestRun = (await deps.store.getAgentRunByTaskId(childRun.taskId)) ?? childRun;
  if (isActiveAgentRunState(latestRun.state)) return 0;
  const state = latestRun.state === "failed" || latestRun.state === "stopped" ? latestRun.state : undefined;
  if (!state) return 0;
  const parentIds = await listWaitingParentIdsForChild(deps, latestRun.taskId);
  if (parentIds.length === 0) return 0;
  const child = await deps.storage.getTask(latestRun.taskId);
  if (!child) return 0;
  if (FINISHED_TASK_STATUSES.has(child.status)) {
    return handBackCompletedChildTask(deps, child.id);
  }
  if (child.needsHuman && state === "stopped") {
    return handBackNeedsHumanChildTask(deps, child.id);
  }

  let resumed = 0;
  for (const parentTaskId of parentIds) {
    const didResume = await transitionChildAndMaybeResumeUmbrella(deps, {
      parentTaskId,
      childTaskId: child.id,
      endState: state,
      stopReason,
    });
    if (didResume) resumed += 1;
  }
  return resumed;
}
