import {
  type AgentRun,
  type ApprovalDecision,
  approvalDecisionPrompt,
  approvalNeedsHuman,
  defaultIdGenerator,
  NotFoundError,
  resolveTaskRef,
  type RunControlInput,
  type RunMilestone,
  type RunMilestoneDetail,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import { ignoreMissingT3Table } from "./provider-availability";
import {
  createActiveT3McpClient,
  reconcileUmbrellaAfterChildNeedsHumanResolved,
  stopTaskT3Run,
  type T3ServiceDeps,
} from "./service";
import { currentTime } from "./service/deps";

const ACTIVE_STATES = new Set<AgentRun["state"]>(["working", "waiting_for_approval", "waiting_subagent"]);
const PAUSED_STATES = new Set<AgentRun["state"]>(["finished", "stopped"]);
const CONTROL_TIMEOUT_MS = 20_000;
const CONTROL_MILESTONE_KINDS = {
  steer: "steered",
  pause: "pause_requested",
  resume: "resumed",
  stop: "stopped",
  approve: "blocked",
  reject: "blocked",
} as const satisfies Record<RunControlInput["action"], RunMilestoneDetail["kind"]>;

export class RunControlConflict extends Error {}

type ApprovalControl = Extract<RunControlInput, { action: "approve" | "reject" }>;

function isApprovalControl(input: RunControlInput): input is ApprovalControl {
  return input.action === "approve" || input.action === "reject";
}

function checkApprovalState(run: AgentRun, input: ApprovalControl): void {
  if (run.awaitingApproval?.id !== input.approvalId) {
    throw new RunControlConflict("This approval has already been answered or is no longer pending.");
  }
  // A finished turn is the usual case: the agent asked, then ended its turn to wait.
  if (ACTIVE_STATES.has(run.state) || run.state === "finished") return;
  throw new RunControlConflict(`Cannot ${input.action} while the run is ${run.state}.`);
}

function approvalDecision(input: ApprovalControl, actor: string): ApprovalDecision {
  return {
    outcome: input.action === "approve" ? "approved" : "rejected",
    actor,
    ...(input.note ? { note: input.note } : {}),
  };
}

function isResumable(run: AgentRun): boolean {
  return run.pauseRequested === true && PAUSED_STATES.has(run.state);
}

/** Whether the run can take a message, or a request to pause. */
function isSteerable(run: AgentRun): boolean {
  return run.pauseRequested !== true && ACTIVE_STATES.has(run.state);
}

function checkControlState(run: AgentRun, input: RunControlInput): void {
  if (run.id !== input.runId) throw new RunControlConflict("The task has a newer run. Refresh before controlling it.");
  if (input.action === "stop" && isControllableStop(run)) return;
  if (run.threadId.startsWith("queued:")) throw new RunControlConflict("The thread has not started yet.");
  if (isApprovalControl(input)) {
    checkApprovalState(run, input);
    return;
  }
  const isAllowed = input.action === "resume" ? isResumable(run) : input.action !== "stop" && isSteerable(run);
  if (isAllowed) return;
  throw new RunControlConflict(`Cannot ${input.action} a run in its current state.`);
}

function controlPrompt(input: RunControlInput, run: AgentRun, actor: string): string {
  const taskId = run.taskId;
  if (isApprovalControl(input)) {
    if (!run.awaitingApproval) throw new RunControlConflict("This approval is no longer pending.");
    return approvalDecisionPrompt(run.awaitingApproval, approvalDecision(input, actor), taskId);
  }
  if (input.action === "steer") return input.text;
  if (input.action === "pause") {
    return `Stop after your current step. Save an accurate checkpoint for task ${taskId}, then end this turn without completing the task or starting another step. A person paused this run; wait for an explicit Resume instruction. This overrides instructions to keep working or set needsHuman before ending.`;
  }
  return `Resume task ${taskId} from its latest saved checkpoint. Read get_task and resume_from_checkpoint first, respect current approval, dependency and needsHuman gates, then continue the approved work. The person has explicitly resumed this paused run.`;
}

function milestoneDetail(input: RunControlInput, run: AgentRun, actor: string): RunMilestoneDetail {
  if (isApprovalControl(input)) {
    const approval = run.awaitingApproval;
    if (!approval) throw new RunControlConflict("This approval is no longer pending.");
    return {
      kind: "blocked",
      reason: approvalNeedsHuman(approval),
      approval: { ...approval, decision: approvalDecision(input, actor) },
    };
  }
  const common = { requestId: input.requestId, actor };
  if (input.action === "steer") return { ...common, kind: "steered", text: input.text };
  if (input.action === "pause") return { ...common, kind: "pause_requested" };
  if (input.action === "resume") return { ...common, kind: "resumed" };
  return { ...common, kind: "stopped" };
}

async function preserveStopCheckpoint(deps: T3ServiceDeps, run: AgentRun, actor: string): Promise<void> {
  const latest = (await deps.storage.getCheckpoints(run.taskId)).at(-1);
  await deps.storage.saveCheckpoint(
    {
      taskId: run.taskId,
      stepIndex: latest ? latest.stepIndex + 1 : 0,
      status: "IN_PROGRESS",
      stateSnapshot: {
        modifiedArtifacts: latest?.stateSnapshot.modifiedArtifacts ?? run.changedPaths ?? [],
        decisionsMade: latest?.stateSnapshot.decisionsMade ?? [],
        summary: `Run stopped by ${actor}. Work after the latest agent checkpoint may be incomplete.`,
        nextStepInstructions:
          latest?.stateSnapshot.nextStepInstructions ?? "Inspect the worktree and task state before continuing.",
        metadata: { stoppedRunId: run.id, ...(latest ? { previousCheckpointId: latest.id } : {}) },
      },
    },
    { actor },
  );
}

async function sendToThread(
  deps: T3ServiceDeps,
  run: AgentRun,
  input: RunControlInput,
  options: { actor: string; signal: AbortSignal },
): Promise<void> {
  const client = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: run.hostId,
    fetchFn: deps.fetchFn,
    now: currentTime(deps),
  });
  await client.sendThreadMessage({
    threadId: run.threadId,
    prompt: controlPrompt(input, run, options.actor),
    clientRequestId: input.requestId,
    signal: options.signal,
    timeoutMs: CONTROL_TIMEOUT_MS,
  });
}

/**
 * Sends the person's answer into the thread and lifts the wait: the needsHuman the request set is
 * cleared first (so a caller who may not edit the task is refused before anything reaches the agent)
 * and put back when the answer cannot be delivered.
 */
async function dispatchApproval(
  deps: T3ServiceDeps,
  run: AgentRun,
  input: ApprovalControl,
  options: { actor: string; signal: AbortSignal },
): Promise<AgentRun> {
  if (!run.awaitingApproval) throw new RunControlConflict("This approval is no longer pending.");
  const reason = approvalNeedsHuman(run.awaitingApproval);
  const task = await deps.storage.getTask(run.taskId);
  const clearNeedsHuman = task?.needsHuman === reason;
  if (clearNeedsHuman) await deps.storage.updateTask(run.taskId, { needsHuman: null }, { actor: options.actor });
  try {
    await sendToThread(deps, run, input, options);
  } catch (error) {
    if (clearNeedsHuman) await deps.storage.updateTask(run.taskId, { needsHuman: reason }, { actor: options.actor });
    throw error;
  }
  const now = currentTime(deps);
  await deps.store.controls.setAwaitingApproval(run.id, null, now);
  if (run.state === "finished") await deps.store.updateAgentRunState(run.taskId, { state: "working", now });
  const updated = (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
  try {
    await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, run.taskId, { actor: options.actor, now });
  } catch (error) {
    console.error("reconciling umbrella after child approval failed", { taskId: run.taskId, error });
  }
  return updated;
}

/** Sets the pause flag before `call` and puts the old value back when it fails. */
async function withPauseRequested(
  deps: T3ServiceDeps,
  run: AgentRun,
  paused: boolean,
  call: () => Promise<void>,
): Promise<void> {
  const pausedBefore = run.pauseRequested === true;
  if (paused === pausedBefore) return call();
  await deps.store.controls.setPauseRequested(run.id, paused, currentTime(deps));
  try {
    await call();
  } catch (error) {
    await deps.store.controls.setPauseRequested(run.id, pausedBefore, currentTime(deps));
    throw error;
  }
}

async function stopRun(deps: T3ServiceDeps, run: AgentRun, actor: string): Promise<void> {
  const result = await stopTaskT3Run(deps, run.taskId);
  await preserveStopCheckpoint(deps, result.run ?? run, actor);
  // A stopped run cannot take an answer any more; its needsHuman stays for the person to clear.
  if (run.awaitingApproval) await deps.store.controls.setAwaitingApproval(run.id, null, currentTime(deps));
}

async function markResumed(deps: T3ServiceDeps, run: AgentRun, actor: string): Promise<void> {
  const now = currentTime(deps);
  await deps.store.controls.setPauseRequested(run.id, false, now);
  await deps.store.updateAgentRunState(run.taskId, { state: "working", now });
  try {
    const parentRows = await ignoreMissingT3Table(deps.store.listAgentRunParentsForChild(run.taskId), []);
    if (parentRows.some((row) => row.state === "needs_human")) {
      await reconcileUmbrellaAfterChildNeedsHumanResolved(deps, run.taskId, { actor, now });
    }
  } catch (error) {
    console.error("reconciling umbrella after child resume failed", { taskId: run.taskId, error });
  }
}

async function dispatchControl(
  deps: T3ServiceDeps,
  run: AgentRun,
  input: RunControlInput,
  options: { actor: string; signal: AbortSignal },
): Promise<AgentRun> {
  if (isApprovalControl(input)) return dispatchApproval(deps, run, input, options);
  if (input.action === "stop") {
    // The flag is cleared first so the normal stop handling runs.
    await withPauseRequested(deps, run, false, () => stopRun(deps, run, options.actor));
  } else {
    // The flag is set before the T3 call so a turn that ends quickly is already treated as paused
    // (no failover continuation or handback).
    const paused = input.action === "pause" || run.pauseRequested === true;
    await withPauseRequested(deps, run, paused, () => sendToThread(deps, run, input, options));
  }
  if (input.action === "resume") await markResumed(deps, run, options.actor);
  return (await deps.store.getAgentRunByTaskId(run.taskId)) ?? run;
}

async function publishControl(deps: T3ServiceDeps, run: AgentRun, milestone: RunMilestone): Promise<void> {
  if (!deps.publishRealtime) return;
  try {
    await deps.publishRealtime({ type: "agent_run.updated", run });
    await deps.publishRealtime({ type: "run_milestone.saved", milestone });
  } catch (error) {
    console.error("Publishing accepted run control failed", { taskId: run.taskId, error });
  }
}

async function findAnsweredApproval(
  deps: T3ServiceDeps,
  taskId: string,
  input: ApprovalControl,
  actor: string,
): Promise<RunMilestone | undefined> {
  const answered = await deps.store.milestones.getApproval(taskId, input.runId, input.approvalId);
  const decision = answered?.detail.kind === "blocked" ? answered.detail.approval?.decision : undefined;
  if (!decision) return undefined;
  if (decision.outcome !== approvalDecision(input, actor).outcome) {
    throw new RunControlConflict("This approval has already been answered differently.");
  }
  return answered;
}

/** The milestone of a control already applied with this request (or, for an answer, this approval). */
async function findReplay(
  deps: T3ServiceDeps,
  taskId: string,
  input: RunControlInput,
  actor: string,
): Promise<RunMilestone | undefined> {
  if (isApprovalControl(input)) return findAnsweredApproval(deps, taskId, input, actor);
  const replay = await deps.store.milestones.getControl(taskId, input.runId, input.requestId);
  if (!replay) return undefined;
  const steerChanged =
    input.action === "steer" && replay.detail.kind === "steered" && replay.detail.text !== input.text;
  if (replay.detail.kind !== CONTROL_MILESTONE_KINDS[input.action] || steerChanged) {
    throw new RunControlConflict("This request ID has already been used for a different control.");
  }
  return replay;
}

export async function controlTaskRun(
  deps: T3ServiceDeps,
  taskRef: string,
  input: RunControlInput,
  options: { actor: string; signal: AbortSignal },
): Promise<{ run: AgentRun; milestone: RunMilestone }> {
  const taskId = await resolveTaskRef(deps.storage, taskRef, { signal: options.signal });
  if (!(await deps.storage.getTask(taskId))) throw new NotFoundError("task", taskRef);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run) throw new NotFoundError("task", taskRef);
  const replay = await findReplay(deps, taskId, input, options.actor);
  if (replay) return { run, milestone: replay };
  checkControlState(run, input);
  if (!(await deps.store.controls.claim(run.id, input.requestId, currentTime(deps)))) {
    throw new RunControlConflict("Another run control is being applied. Try again shortly.");
  }
  try {
    const current = await deps.store.getAgentRunByTaskId(taskId);
    if (!current) throw new NotFoundError("task", taskRef);
    const accepted = await findReplay(deps, taskId, input, options.actor);
    if (accepted) return { run: current, milestone: accepted };
    checkControlState(current, input);
    const detail = milestoneDetail(input, current, options.actor);
    const updated = await dispatchControl(deps, current, input, options);
    const milestone = await deps.store.milestones.save({ run: updated, detail, now: currentTime(deps) });
    await publishControl(deps, updated, milestone);
    return { run: updated, milestone };
  } finally {
    await deps.store.controls.release(run.id, input.requestId);
  }
}

/** Whether a stop goes through run controls (and leaves a `stopped` milestone) rather than a plain stop. */
function isControllableStop(run: AgentRun): boolean {
  return ACTIVE_STATES.has(run.state) || run.state === "queued" || run.pauseRequested === true;
}

/** The legacy stop route: records who stopped a live run; other runs keep the plain stop behaviour. */
export async function stopTaskRunWithMilestone(
  deps: T3ServiceDeps,
  taskId: string,
  options: { actor: string; signal: AbortSignal },
): Promise<T3TaskRunLiveResponse> {
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run || !isControllableStop(run)) return stopTaskT3Run(deps, taskId);
  const stopInput: RunControlInput = { action: "stop", runId: run.id, requestId: defaultIdGenerator() };
  const result = await controlTaskRun(deps, taskId, stopInput, options);
  return { run: result.run, pendingQuestions: [] };
}
