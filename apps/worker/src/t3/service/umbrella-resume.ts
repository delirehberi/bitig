import {
  type AgentRun,
  type AgentRunChild,
  buildT3SubagentBatchHandbackComment,
  buildT3SubagentBatchHandbackPrompt,
  compareTasks,
  isActiveAgentRunState,
  type T3SubagentBatchHandbackChildItem,
  type Task,
} from "@bitig/core";
import { buildBatchChildHandbackItem, ensureParentChildRows, selectCurrentBatchChildren } from "./child-batch";
import { type AgentRunChildEndState, claimChildEnd, endedChildState, FINISHED_TASK_STATUSES } from "./child-state";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { connectT3Host } from "./connection";
import { currentTime, publishRun, publishRunChild, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { labelTask, syncParentWaitingSubagentState } from "./umbrella-parent";

export interface ChildTransition {
  readonly parentTaskId: string;
  readonly childTaskId: string;
  readonly endState: AgentRunChildEndState;
  readonly stopReason?: string | undefined;
}

/** Ends the child's row. A row that already ended only changes when the task got done after all. */
async function endTargetChild(
  deps: T3ServiceDeps,
  row: AgentRunChild,
  end: { readonly state: AgentRunChildEndState; readonly run: AgentRun | undefined; readonly now: number },
): Promise<void> {
  if (row.state === "running") {
    await claimChildEnd(deps, row, end);
    return;
  }
  if (end.state !== "done" || row.state === "done") return;
  const updated = await deps.store.updateAgentRunChild(row.parentTaskId, row.childTaskId, {
    state: "done",
    branch: end.run?.branch,
    headSha: end.run?.headSha,
    finishedAt: end.now,
    now: end.now,
  });
  await publishRunChild(deps, updated);
}

/** Ends running siblings whose tasks finished or whose sessions ended concurrently. */
async function endFinishedSiblings(
  deps: T3ServiceDeps,
  siblings: readonly AgentRunChild[],
  now: number,
): Promise<void> {
  for (const sibling of siblings) {
    if (sibling.state !== "running") continue;
    const [task, run] = await Promise.all([
      deps.storage.getTask(sibling.childTaskId),
      deps.store.getAgentRunByTaskId(sibling.childTaskId),
    ]);
    const state = task ? endedChildState(task, run) : "done";
    if (state) await claimChildEnd(deps, sibling, { state, run, now });
  }
}

/** Claims the umbrella's wait, so concurrent endings of the last two children only resume it once. */
async function claimUmbrellaResume(
  deps: T3ServiceDeps,
  parentRun: AgentRun,
  now: number,
): Promise<AgentRun | undefined> {
  const { taskId, waitingForTaskId } = parentRun;
  return waitingForTaskId
    ? deps.store.claimAgentRunWaitingFor(taskId, waitingForTaskId, { state: "working", now })
    : deps.store.updateAgentRunState(taskId, { state: "working", now });
}

/** A finished umbrella task is not resumed; its run only stops waiting. */
async function dropUmbrellaWait(deps: T3ServiceDeps, parentRun: AgentRun, now: number): Promise<void> {
  const { taskId, waitingForTaskId } = parentRun;
  if (!waitingForTaskId) return;
  await publishRun(
    deps,
    await deps.store.claimAgentRunWaitingFor(taskId, waitingForTaskId, { state: "finished", now }),
  );
}

async function loadBatchItems(
  deps: T3ServiceDeps,
  rows: readonly AgentRunChild[],
  input: ChildTransition,
): Promise<T3SubagentBatchHandbackChildItem[]> {
  const items: T3SubagentBatchHandbackChildItem[] = [];
  for (const row of rows) {
    const stopReason = row.childTaskId === input.childTaskId ? input.stopReason : undefined;
    const item = await buildBatchChildHandbackItem(deps, row, stopReason);
    if (item) items.push(item);
  }
  return items.sort((a, b) => compareTasks(a.child, b.child));
}

/** Restores the child row and `waitingForTaskId`, so a later live-status check retries when T3 reconnects. */
async function restoreUmbrellaWait(
  deps: T3ServiceDeps,
  { parentTaskId, childTaskId }: ChildTransition,
  now: number,
): Promise<void> {
  await deps.store.updateAgentRunChild(parentTaskId, childTaskId, { state: "running", finishedAt: null, now });
  await publishRun(deps, await deps.store.setAgentRunWaitingFor(parentTaskId, { childTaskId, now }));
}

/** Sends the batch's results to the umbrella thread and records them on the umbrella task. */
async function resumeUmbrella(
  deps: T3ServiceDeps,
  input: ChildTransition,
  umbrella: { readonly task: Task; readonly run: AgentRun; readonly now: number },
  rows: readonly AgentRunChild[],
): Promise<boolean> {
  const { run, now } = umbrella;
  const parentLabel = await labelTask(deps.storage, umbrella.task);
  const children = await loadBatchItems(deps, selectCurrentBatchChildren(rows), input);
  if (children.length === 0) {
    await publishRun(deps, run);
    return false;
  }

  const hostId = requireRecordedHostId(run.hostId);
  try {
    const mcpClient = await connectT3Host(deps, hostId, now);
    const prompt = buildT3SubagentBatchHandbackPrompt({ parentLabel, children });
    await mcpClient.sendThreadMessage({ threadId: run.threadId, prompt });
  } catch (err) {
    await restoreUmbrellaWait(deps, input, now);
    const childLabels = children.map((item) => item.childLabel).join(", ");
    throw new Error(`resuming the T3 session of ${parentLabel} after ${childLabels}`, { cause: err });
  }

  await publishRun(deps, run);
  const body = buildT3SubagentBatchHandbackComment({ parentLabel, children });
  await (deps.automaticStorage ?? deps.storage).addComment(
    { taskId: umbrella.task.id, body, authorType: "agent", author: T3_BITIG_COMMENT_AUTHOR },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  return run.state === "working";
}

/** Ends the child and its finished siblings. Resolves `false` when the child has no row or still runs. */
async function endBatchChildren(
  deps: T3ServiceDeps,
  parentRun: AgentRun,
  { childTaskId, endState }: ChildTransition,
  now: number,
): Promise<boolean> {
  const children = await ensureParentChildRows(deps, parentRun, now);
  const targetRow = children.find((child) => child.childTaskId === childTaskId);
  if (!targetRow) return false;
  const run = await deps.store.getAgentRunByTaskId(childTaskId);
  const runEnded = endState === "failed" || endState === "stopped";
  if (runEnded && run && isActiveAgentRunState(run.state)) return false;
  await endTargetChild(deps, targetRow, { state: endState, run, now });
  await endFinishedSiblings(
    deps,
    children.filter((child) => child !== targetRow),
    now,
  );
  return true;
}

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
  input: ChildTransition,
): Promise<boolean> {
  if (!deps.encryptionKey) return false;
  const { parentTaskId } = input;
  const now = currentTime(deps);
  const parentRun = await deps.store.getAgentRunByTaskId(parentTaskId);
  if (!parentRun || !(await endBatchChildren(deps, parentRun, input, now))) return false;

  const rows = await deps.store.listAgentRunChildren(parentTaskId);
  if (rows.some((row) => row.state === "running")) {
    // Keep the umbrella waiting on the remaining running sibling(s).
    await syncParentWaitingSubagentState(deps, parentTaskId, now);
    return false;
  }

  const currentParentRun = (await deps.store.getAgentRunByTaskId(parentTaskId)) ?? parentRun;
  const parentTask = await deps.storage.getTask(parentTaskId);
  if (!parentTask || FINISHED_TASK_STATUSES.has(parentTask.status)) {
    await dropUmbrellaWait(deps, currentParentRun, now);
    return false;
  }
  const claimed = await claimUmbrellaResume(deps, currentParentRun, now);
  return claimed ? resumeUmbrella(deps, input, { task: parentTask, run: claimed, now }, rows) : false;
}
