import { type AgentRun, DEFAULT_RUN_IDLE_MS, isActiveAgentRunState, isRunIdle } from "@bitig/core";
import type { ActivityReadout } from "./activity-read";
import { RunControlConflict } from "./run-control-conflict";
import { createActiveT3McpClient, type T3ServiceDeps } from "./service";
import { currentTime, requireRecordedHostId } from "./service/deps";
import { interruptRunThread } from "./service/run-actions";
import { storeRunState } from "./service/run-state";
import { resolveUmbrellaRunState } from "./service/umbrella-run-state";
import { readLiveRunActivity } from "./silent-runs";

const RESTART_TIMEOUT_MS = 20_000;
const UNREADABLE_MESSAGE = "The run's thread could not be read, so it cannot be restarted safely. Try again shortly.";
const ACTIVE_MESSAGE = "The run is active again, so it was not restarted. Refresh to see its current state.";

export interface RestartOptions {
  readonly requestId: string;
  readonly signal: AbortSignal;
}

const GIT_METADATA_PROMPT =
  " Its children cannot start without clean Git metadata: commit your tracked changes, then call report_t3_git_metadata with branch, headSha, worktreePath and dirty: false before you start them.";

/** The message that continues a restarted thread from the task's latest checkpoint, not from the lost turn. */
function restartPrompt(taskId: string, cause: string): string {
  return `${cause}, and a person restarted this run. Resume task ${taskId} from its latest saved checkpoint. Read get_task and resume_from_checkpoint first, respect current approval, dependency and needsHuman gates, then continue the approved work.`;
}

async function readForRestart(deps: T3ServiceDeps, run: AgentRun, options: RestartOptions): Promise<ActivityReadout> {
  return readLiveRunActivity(
    { store: deps.store, encryptionKey: deps.encryptionKey, fetchFn: deps.fetchFn, now: currentTime(deps) },
    run,
    options.signal,
  ).catch((error: unknown) => {
    throw new RunControlConflict(UNREADABLE_MESSAGE, { cause: error });
  });
}

/**
 * Refuses the restart unless a live read right now shows the thread idle with no awaited background work
 * (BIT-393). Stored state can be stale: a run may have come back to life since the last sweep. An
 * unreadable thread is refused too, because it cannot be shown to be dead.
 */
async function assertLiveSilence(deps: T3ServiceDeps, run: AgentRun, options: RestartOptions): Promise<void> {
  const now = currentTime(deps);
  const readout = await readForRestart(deps, run, options);
  if (!isRunIdle(readout.state, readout.activity.lastEventAt, now, DEFAULT_RUN_IDLE_MS)) {
    throw new RunControlConflict(ACTIVE_MESSAGE);
  }
}

async function sendRestartPrompt(
  deps: T3ServiceDeps,
  run: AgentRun,
  options: RestartOptions & { readonly prompt: string },
): Promise<void> {
  const mcpClient = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: requireRecordedHostId(run.hostId),
    fetchFn: deps.fetchFn,
    now: currentTime(deps),
  });
  await mcpClient.sendThreadMessage({
    threadId: run.threadId,
    prompt: options.prompt,
    clientRequestId: options.requestId,
    signal: options.signal,
    timeoutMs: RESTART_TIMEOUT_MS,
  });
}

/**
 * Restarts a silent run in place (BIT-393): interrupts its dead turn, then continues the same thread
 * from the latest checkpoint. An umbrella first hands over its finished children's results, which
 * resumes it on this thread when they are handed back. No second run is started. The silence clock
 * restarts from now.
 */
export async function restartSilentRun(deps: T3ServiceDeps, run: AgentRun, options: RestartOptions): Promise<void> {
  await assertLiveSilence(deps, run, options);
  const now = currentTime(deps);
  await interruptRunThread(deps, run, now);
  const handedBackState = await resolveUmbrellaRunState(deps, run, "finished");
  if (handedBackState === "finished") {
    const prompt = restartPrompt(run.taskId, "The previous turn stopped responding");
    await sendRestartPrompt(deps, run, { ...options, prompt });
    await deps.store.updateAgentRunState(run.taskId, { state: "working", now });
  }
  await deps.store.recordAgentRunActivity(run, now);
  await deps.store.setAgentRunSilentSince(run, null);
}

/** Run states of a run whose thread has no live turn, as far as Bitig knows. */
const ENDED_STATES: ReadonlySet<AgentRun["state"]> = new Set<AgentRun["state"]>([
  "finished",
  "failed",
  "stopped",
  "offline",
  "waiting_subagent",
]);

/**
 * Continues the thread of a run that ended while its task stayed open (#BIT-456). A live read must show
 * that no turn is running. An umbrella whose children ended gets their results first, which resumes it.
 */
export async function restartEndedRun(
  deps: T3ServiceDeps,
  run: AgentRun,
  options: RestartOptions & { readonly needsGitMetadata: boolean },
): Promise<void> {
  if (!ENDED_STATES.has(run.state)) throw new RunControlConflict(ACTIVE_MESSAGE);
  const { state } = await readForRestart(deps, run, options);
  if (isActiveAgentRunState(state)) throw new RunControlConflict(ACTIVE_MESSAGE);
  if ((await resolveUmbrellaRunState(deps, run, "finished")) !== "finished") return;
  const prompt = restartPrompt(run.taskId, "The previous turn ended before the task was done");
  await sendRestartPrompt(deps, run, {
    ...options,
    prompt: options.needsGitMetadata ? `${prompt}${GIT_METADATA_PROMPT}` : prompt,
  });
  const now = currentTime(deps);
  await deps.store.recordAgentRunActivity(run, now);
  await storeRunState(deps, run, "working", now);
}
