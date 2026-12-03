import {
  NotFoundError,
  defaultIdGenerator,
  resolveTaskRef,
  type AgentRun,
  type RunControlInput,
  type RunMilestone,
  type RunMilestoneDetail,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import { createActiveT3McpClient, stopTaskT3Run, type T3ServiceDeps } from "./service";

const ACTIVE_STATES = new Set<AgentRun["state"]>(["working", "waiting_for_approval", "waiting_subagent"]);
const PAUSED_STATES = new Set<AgentRun["state"]>(["finished", "stopped"]);
const CONTROL_TIMEOUT_MS = 20_000;

export class RunControlConflict extends Error {}

function checkControlState(run: AgentRun, input: RunControlInput): void {
  if (run.id !== input.runId) throw new RunControlConflict("The task has a newer run. Refresh before controlling it.");
  if (input.action === "stop" && isControllableStop(run)) return;
  if (run.threadId.startsWith("queued:")) throw new RunControlConflict("The thread has not started yet.");
  if (input.action === "resume" && run.pauseRequested && PAUSED_STATES.has(run.state)) return;
  if (input.action === "steer" && ACTIVE_STATES.has(run.state) && !run.pauseRequested) return;
  if (input.action === "pause" && ACTIVE_STATES.has(run.state) && !run.pauseRequested) return;
  throw new RunControlConflict(`Cannot ${input.action} a run in its current state.`);
}

function controlPrompt(input: RunControlInput, taskId: string): string {
  if (input.action === "steer") return input.text;
  if (input.action === "pause") {
    return `Stop after your current step. Save an accurate checkpoint for task ${taskId}, then end this turn without completing the task or starting another step. A person paused this run; wait for an explicit Resume instruction. This overrides instructions to keep working or set needsHuman before ending.`;
  }
  return `Resume task ${taskId} from its latest saved checkpoint. Read get_task and resume_from_checkpoint first, respect current approval, dependency and needsHuman gates, then continue the approved work. The person has explicitly resumed this paused run.`;
}

function milestoneDetail(input: RunControlInput, actor: string): RunMilestoneDetail {
  const common = { requestId: input.requestId, actor };
  if (input.action === "steer") return { ...common, kind: "steered", text: input.text };
  if (input.action === "pause") return { ...common, kind: "pause_requested" };
  if (input.action === "resume") return { ...common, kind: "resumed" };
  return { ...common, kind: "stopped" };
}

async function preserveStopCheckpoint(deps: T3ServiceDeps, run: AgentRun, actor: string): Promise<void> {
  const latest = (await deps.storage.getCheckpoints(run.taskId)).at(-1);
  await deps.storage.saveCheckpoint({
    taskId: run.taskId,
    stepIndex: latest ? latest.stepIndex + 1 : 0,
    status: "IN_PROGRESS",
    stateSnapshot: {
      modifiedArtifacts: latest?.stateSnapshot.modifiedArtifacts ?? run.changedPaths ?? [],
      decisionsMade: latest?.stateSnapshot.decisionsMade ?? [],
      summary: `Run stopped by ${actor}. Work after the latest agent checkpoint may be incomplete.`,
      nextStepInstructions: latest?.stateSnapshot.nextStepInstructions ?? "Inspect the worktree and task state before continuing.",
      metadata: { stoppedRunId: run.id, ...(latest ? { previousCheckpointId: latest.id } : {}) },
    },
  }, { actor });
}

async function dispatchControl(
  deps: T3ServiceDeps,
  run: AgentRun,
  input: RunControlInput,
  options: { actor: string; signal: AbortSignal },
): Promise<AgentRun> {
  const pausedBefore = run.pauseRequested === true;
  // The flag is set before the T3 call so a turn that ends quickly is already treated as paused
  // (no failover continuation or handback). A stop clears it first so the normal stop handling runs.
  const pausedDuring = input.action === "pause" ? true : input.action === "stop" ? false : pausedBefore;
  if (pausedDuring !== pausedBefore) await deps.store.controls.setPauseRequested(run.id, pausedDuring, deps.now?.() ?? Date.now());
  try {
    if (input.action === "stop") {
      const result = await stopTaskT3Run(deps, run.taskId);
      await preserveStopCheckpoint(deps, result.run ?? run, options.actor);
    } else {
      const client = await createActiveT3McpClient({
        store: deps.store, encryptionKey: deps.encryptionKey, hostId: run.hostId,
        fetchFn: deps.fetchFn, now: deps.now?.() ?? Date.now(),
      });
      await client.sendThreadMessage({
        threadId: run.threadId, prompt: controlPrompt(input, run.taskId), clientRequestId: input.requestId,
        signal: options.signal, timeoutMs: CONTROL_TIMEOUT_MS,
      });
    }
  } catch (error) {
    if (pausedDuring !== pausedBefore) await deps.store.controls.setPauseRequested(run.id, pausedBefore, deps.now?.() ?? Date.now());
    throw error;
  }
  if (input.action === "resume") {
    const now = deps.now?.() ?? Date.now();
    await deps.store.controls.setPauseRequested(run.id, false, now);
    await deps.store.updateAgentRunState(run.taskId, { state: "working", now });
  }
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
  const detail = milestoneDetail(input, options.actor);
  const replay = await deps.store.milestones.getControl(taskId, input.runId, input.requestId);
  if (replay) {
    if (replay.detail.kind !== detail.kind || (input.action === "steer" && replay.detail.kind === "steered" && replay.detail.text !== input.text)) {
      throw new RunControlConflict("This request ID has already been used for a different control.");
    }
    return { run, milestone: replay };
  }
  checkControlState(run, input);
  if (!(await deps.store.controls.claim(run.id, input.requestId, deps.now?.() ?? Date.now()))) {
    throw new RunControlConflict("Another run control is being applied. Try again shortly.");
  }
  try {
    const current = await deps.store.getAgentRunByTaskId(taskId);
    if (!current) throw new NotFoundError("task", taskRef);
    const accepted = await deps.store.milestones.getControl(taskId, input.runId, input.requestId);
    if (accepted) return { run: current, milestone: accepted };
    checkControlState(current, input);
    const updated = await dispatchControl(deps, current, input, options);
    const milestone = await deps.store.milestones.save({ run: updated, detail, now: deps.now?.() ?? Date.now() });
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
  const result = await controlTaskRun(deps, taskId, { action: "stop", runId: run.id, requestId: defaultIdGenerator() }, options);
  return { run: result.run, pendingQuestions: [] };
}
