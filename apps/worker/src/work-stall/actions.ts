import {
  type AgentRun,
  defaultIdGenerator,
  isActiveAgentRunState,
  isUmbrellaMissingGitNeedsHuman,
  NotFoundError,
  type WorkStall,
  type WorkStallAction,
  workStallActions,
  type WorkStallCode,
} from "@bitig/core";
import { D1WorkStallStore } from "@bitig/storage-d1";
import { RunControlConflict } from "../t3/run-control-conflict";
import { controlTaskRun, stopTaskRunWithMilestone } from "../t3/run-controls";
import { recordRunMilestones } from "../t3/run-milestones";
import { restartEndedRun } from "../t3/run-restart";
import { launchTaskInT3, resumeTaskT3RunNow } from "../t3/service";
import { currentTime } from "../t3/service/deps";
import { isPlaceholderThreadId } from "../t3/service/queue-payloads";
import { dispatchWorkQueues } from "../work-queue/dispatcher";
import {
  changeWorkQueueState,
  retryWorkQueueEntry,
  takeOutStalledEntry,
  type WorkQueueActor,
  type WorkQueueServiceDeps,
} from "../work-queue/service";
import type { WorkStallDeps } from "./snapshot";
import { syncWorkStalls } from "./sync";

const CLEARED_MESSAGE = "This work is no longer stalled. Refresh to see its current state.";

export type WorkStallActionDeps = WorkStallDeps & WorkQueueServiceDeps;

export interface WorkStallActionInput {
  readonly stallId: string;
  readonly action: WorkStallAction;
  readonly actor: WorkQueueActor;
  readonly signal: AbortSignal;
}

type StallHandler = (deps: WorkStallActionDeps, stall: WorkStall, input: WorkStallActionInput) => Promise<void>;

function requireSubjectId(id: string | null): string {
  if (id === null) throw new RunControlConflict("This stall has nothing the action can apply to.");
  return id;
}

async function requireRun(deps: WorkStallActionDeps, stall: WorkStall): Promise<AgentRun> {
  const run = await deps.t3.store.getAgentRunByTaskId(requireSubjectId(stall.taskId));
  if (!run) throw new RunControlConflict(CLEARED_MESSAGE);
  return run;
}

const restartSilent: StallHandler = async (deps, stall, { actor, signal }) => {
  const run = await requireRun(deps, stall);
  const control = { action: "restart", runId: run.id, requestId: defaultIdGenerator() } as const;
  await controlTaskRun(deps.t3, run.taskId, control, { actor: actor.name, signal });
};

const retryEntry: StallHandler = async (deps, stall, { actor }) => {
  await retryWorkQueueEntry(deps, requireSubjectId(stall.queueEntryId), {}, actor);
};

async function clearAutoMissingGitNeedsHuman(
  deps: WorkStallActionDeps,
  taskId: string,
  actor: WorkQueueActor,
): Promise<void> {
  const task = await deps.t3.storage.getTask(taskId);
  if (task && isUmbrellaMissingGitNeedsHuman(task.needsHuman)) {
    await deps.t3.storage.updateTask(taskId, { needsHuman: null }, { actor: actor.name, userId: actor.id });
  }
}

/** Continues the run's thread under the run-control lock, so a second click cannot send a second message. */
const restartEnded: StallHandler = async (deps, stall, input) => {
  const { t3 } = deps;
  const { actor, signal } = input;
  const run = await requireRun(deps, stall);
  if (isPlaceholderThreadId(run.threadId)) {
    // The launch never reached T3. The queue keeps the model and workspace it chose for the item.
    if (stall.queueEntryId) return retryEntry(deps, stall, input);
    await launchTaskInT3(t3, { taskRef: run.taskId, workspaceStrategy: "worktree", actor: actor.name });
    return;
  }
  const requestId = defaultIdGenerator();
  if (!(await t3.store.controls.claim(run.id, requestId, currentTime(t3)))) {
    throw new RunControlConflict("Another run control is being applied. Try again shortly.");
  }
  try {
    const current = await requireRun(deps, stall);
    if (current.id !== run.id) throw new RunControlConflict(CLEARED_MESSAGE);
    const needsGitMetadata = stall.code === "umbrella_missing_git";
    await restartEndedRun(t3, current, { requestId, signal, needsGitMetadata });
    if (needsGitMetadata) await clearAutoMissingGitNeedsHuman(deps, run.taskId, actor);
    await recordRunMilestones(t3, run.taskId, [{ kind: "resumed", requestId, actor: actor.name }]);
  } finally {
    await t3.store.controls.release(run.id, requestId);
  }
};

const restartLimited: StallHandler = async (deps, stall) => {
  const { resumed, message } = await resumeTaskT3RunNow(deps.t3, requireSubjectId(stall.taskId));
  if (!resumed) throw new RunControlConflict(message ?? "The run could not be resumed.");
};

const restartQueue: StallHandler = async ({ db, orgId, t3 }, _stall, { signal }) => {
  await dispatchWorkQueues({ db, orgId, t3, signal });
};

const resumeQueue: StallHandler = async (deps, stall, input) => {
  await changeWorkQueueState(deps, requireSubjectId(stall.queueId), "resume", input.actor);
  await restartQueue(deps, stall, input);
};

/** How each stall restarts. `workStallActions` offers no restart for the codes that are missing here. */
const RESTARTS: Partial<Record<WorkStallCode, StallHandler>> = {
  run_silent: restartSilent,
  run_ended: restartEnded,
  host_offline: restartEnded,
  umbrella_missing_git: restartEnded,
  umbrella_children_idle: restartEnded,
  limit_without_retry: restartLimited,
  queue_entry_failed: retryEntry,
  queue_no_progress: restartQueue,
  host_sign_in_expired: resumeQueue,
};

const restart: StallHandler = async (deps, stall, input) => {
  const handler = RESTARTS[stall.code];
  if (!handler) throw new RunControlConflict("Restarting this item cannot clear its stall.");
  await handler(deps, stall, input);
};

/** Stops what is left of the run, closes the queue entry and returns the task to the backlog. */
function takeOut(to: "skipped" | "cancelled"): StallHandler {
  return async (deps, stall, { actor, signal }) => {
    const { storage, store } = deps.t3;
    const taskId = requireSubjectId(stall.taskId);
    const run = await store.getAgentRunByTaskId(taskId);
    if (run && isActiveAgentRunState(run.state)) {
      await stopTaskRunWithMilestone(deps.t3, taskId, { actor: actor.name, signal });
    }
    const { queueId, queueEntryId: entryId } = stall;
    if (queueId && entryId) await takeOutStalledEntry(deps, { queueId, entryId, to }, actor);
    const task = await storage.getTask(taskId);
    if (task?.status !== "in_progress") return;
    await storage.updateTask(taskId, { status: "todo" }, { actor: actor.name, userId: actor.id });
  };
}

const HANDLERS: Readonly<Record<WorkStallAction, StallHandler>> = {
  restart,
  skip: takeOut("skipped"),
  remove: takeOut("cancelled"),
};

/**
 * Applies a person's action to a stall (#BIT-456) and resolves to the stall afterwards, which is cleared
 * when the action worked. The stall is checked again first, so work that moves by now is never touched.
 */
export async function actOnWorkStall(deps: WorkStallActionDeps, input: WorkStallActionInput): Promise<WorkStall> {
  const stalls = new D1WorkStallStore(deps.db, deps.orgId);
  await syncWorkStalls(deps);
  const stall = await stalls.get(input.stallId);
  if (!stall) throw new NotFoundError("work_stall", input.stallId);
  if (stall.clearedAt !== null) throw new RunControlConflict(CLEARED_MESSAGE);
  if (!workStallActions(stall).includes(input.action)) {
    throw new RunControlConflict(`Cannot ${input.action} this item: ${stall.reason}`);
  }
  await HANDLERS[input.action](deps, stall, input);
  await syncWorkStalls(deps);
  return (await stalls.get(stall.id)) ?? stall;
}
