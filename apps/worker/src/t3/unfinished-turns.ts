import {
  isPullRequestWatchBackgroundTaskId,
  type AgentRun,
  type RunMilestoneDetail,
  type T3PendingBackgroundTask,
  type Task,
} from "@bitig/core";
import { createActiveT3McpClient } from "./service";
import { liveThreadState } from "./service/thread-state";
import { recordRunMilestones } from "./run-milestones";
import { currentTime, type T3ServiceDeps } from "./service/deps";

const UNFINISHED_TURN_RUN_LIMIT = 50;
const NEEDS_HUMAN_FALLBACK = "The agent's next turn ended while this task was still in progress.";

function hasBackgroundWork(pendingTasks: readonly T3PendingBackgroundTask[]): boolean {
  return pendingTasks.some((task) => !isPullRequestWatchBackgroundTaskId(task.taskId));
}

async function progressKey(deps: T3ServiceDeps, task: Task, run: AgentRun): Promise<string> {
  const checkpoints = await deps.storage.getCheckpoints(task.id);
  const progress = JSON.stringify({
    completedSteps: (task.checklist ?? []).filter((step) => step.done).map((step) => step.text),
    headSha: run.headSha ?? null,
    checkpoints: checkpoints.map(({ id, stepIndex, status, stateSnapshot }) => ({
      id,
      stepIndex,
      status,
      stateSnapshot,
    })),
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(progress));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function openStep(task: Task): string {
  const step = (task.checklist ?? []).find((item) => !item.done);
  return step ? `The agent's next turn ended before completing this step: ${step.text}` : NEEDS_HUMAN_FALLBACK;
}

function isLaterTurn(current: string, previous: string): boolean {
  return Date.parse(current) > Date.parse(previous);
}

async function readFinishedTurn(deps: T3ServiceDeps, run: AgentRun): Promise<{ completedAt: string } | undefined> {
  const client = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: run.hostId,
    fetchFn: deps.fetchFn,
    now: currentTime(deps),
  });
  const live = await client.readThreadLiveStatus(run.threadId);
  const pendingTasks = live.thread?.pendingBackgroundTasks;
  if (liveThreadState(live) !== "finished" || pendingTasks === undefined || hasBackgroundWork(pendingTasks))
    return undefined;
  return { completedAt: live.recentRuns?.[0]?.completedAt ?? run.updatedAt };
}

async function hasActiveChildren(deps: T3ServiceDeps, taskId: string): Promise<boolean> {
  const children = await deps.store.listAgentRunChildren(taskId);
  return children.some((child) => child.state === "running");
}

async function currentOpenTask(deps: T3ServiceDeps, run: AgentRun): Promise<Task | undefined> {
  if (run.state !== "finished" || run.pauseRequested || (await hasActiveChildren(deps, run.taskId))) return undefined;
  const task = await deps.storage.getTask(run.taskId);
  return task?.status === "in_progress" && !task.needsHuman ? task : undefined;
}

async function sendNudge(deps: T3ServiceDeps, run: AgentRun, progress: string, completedAt: string): Promise<void> {
  const claimed = await deps.store.milestones.claimTurnNudge({
    run,
    phase: "nudged",
    progressKey: progress,
    turnCompletedAt: completedAt,
    now: currentTime(deps),
  });
  if (!claimed) return;
  try {
    const client = await createActiveT3McpClient({
      store: deps.store,
      encryptionKey: deps.encryptionKey,
      hostId: run.hostId,
      fetchFn: deps.fetchFn,
      now: currentTime(deps),
    });
    await client.sendThreadMessage({
      threadId: run.threadId,
      clientRequestId: `unfinished-turn:${run.id}:${progress}:${completedAt}`,
      prompt:
        "Your turn ended while this task is still in progress. Please continue and complete the task, or set needsHuman with the specific open step or blocker.",
    });
  } catch (error) {
    await deps.store.milestones.releaseTurnNudge(run.id, progress);
    throw error;
  }
}

async function escalate(deps: T3ServiceDeps, run: AgentRun, progress: string, completedAt: string): Promise<void> {
  const claimed = await deps.store.milestones.claimTurnNudge({
    run,
    phase: "escalated",
    progressKey: progress,
    turnCompletedAt: completedAt,
    now: currentTime(deps),
  });
  if (!claimed) return;
  const latestRun = await deps.store.getAgentRunByTaskId(run.taskId);
  const task = latestRun ? await currentOpenTask(deps, latestRun) : undefined;
  if (!task) return;
  const reason = openStep(task);
  await deps.storage.updateTask(task.id, { needsHuman: reason });
  const detail: RunMilestoneDetail = { kind: "question", question: reason };
  await recordRunMilestones(deps, task.id, [detail]);
}

async function sweepRun(deps: T3ServiceDeps, run: AgentRun): Promise<void> {
  const task = await currentOpenTask(deps, run);
  if (!task) return;
  const turn = await readFinishedTurn(deps, run);
  if (!turn) return;
  const progress = await progressKey(deps, task, run);
  const previous = await deps.store.milestones.getTurnNudge(task.id, run.id, progress);
  if (!previous) {
    await sendNudge(deps, run, progress, turn.completedAt);
    return;
  }
  if (previous.detail.kind !== "turn_nudge" || previous.detail.phase !== "nudged") return;
  if (!isLaterTurn(turn.completedAt, previous.detail.turnCompletedAt)) return;
  await escalate(deps, run, progress, turn.completedAt);
}

/** Nudges unfinished tasks after an ended T3 turn, using the scheduled cron rather than a browser poll. */
export async function sweepUnfinishedTurns(deps: T3ServiceDeps): Promise<void> {
  const runs = (await deps.store.listAgentRuns()).filter((run) => run.state === "finished" && !run.pauseRequested);
  for (const run of runs.slice(0, UNFINISHED_TURN_RUN_LIMIT)) {
    try {
      await sweepRun(deps, run);
    } catch (error) {
      console.error("unfinished turn sweep failed", { runId: run.id, taskId: run.taskId, error });
    }
  }
}
