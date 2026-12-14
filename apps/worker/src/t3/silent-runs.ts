import { type AgentRun, isRunIdle, type RealtimeEvent, type RunStuck, toRunEndReason, toTimestamp } from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import { type ActivityReadout, readThreadActivity } from "./activity-read";
import { createActiveT3McpClient } from "./service";
import { requireRecordedHostId } from "./service/deps";

/** Working runs one organisation's sweep reads per cron tick, so a large backlog cannot exhaust the tick. */
const SILENT_SWEEP_RUN_LIMIT = 50;
const SILENT_SWEEP_TIMEOUT_MS = 10_000;

export interface LiveRunReadDeps {
  readonly store: T3D1Store;
  readonly encryptionKey: string;
  readonly fetchFn?: typeof fetch | undefined;
  readonly now: number;
}

export interface SilentRunSweepInput extends LiveRunReadDeps {
  readonly publish: (event: RealtimeEvent) => Promise<void>;
}

/** Reads a run's thread from T3 now. Silence is only ever decided on a reading like this (BIT-393). */
export async function readLiveRunActivity(
  deps: LiveRunReadDeps,
  run: AgentRun,
  signal: AbortSignal,
): Promise<ActivityReadout> {
  const client = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: requireRecordedHostId(run.hostId),
    fetchFn: deps.fetchFn,
    now: deps.now,
  });
  return readThreadActivity(client, run.threadId, signal);
}

/**
 * Checks one organisation's working runs for silence without an open browser tab (BIT-393). A run is
 * confirmed silent only by a successful live read that shows its thread idle, and that flag is cleared
 * by the next read that shows activity. Nothing is interrupted here: restarting a run is a person's
 * decision.
 */
export async function sweepSilentRuns(input: SilentRunSweepInput): Promise<void> {
  const runs = (await input.store.listAgentRuns()).filter((run) => run.state === "working");
  for (const run of runs.slice(0, SILENT_SWEEP_RUN_LIMIT)) await sweepRun(input, run);
}

async function sweepRun(input: SilentRunSweepInput, run: AgentRun): Promise<void> {
  if (!run.hostId) return;
  try {
    const readout = await readLiveRunActivity(input, run, AbortSignal.timeout(SILENT_SWEEP_TIMEOUT_MS));
    if (readout.state !== "working") return;
    const lastEventAt = readout.activity.lastEventAt;
    const observed = (await input.store.recordAgentRunActivity(run, Date.parse(lastEventAt))) ?? run;
    if (!isRunIdle(readout.state, lastEventAt, input.now)) {
      await clearSilence(input, observed);
      return;
    }
    await confirmSilence(input, observed, readout);
  } catch (error) {
    console.error("silent run sweep failed", { runId: run.id, taskId: run.taskId, error });
  }
}

async function clearSilence(input: SilentRunSweepInput, run: AgentRun): Promise<void> {
  if (run.silentSince === undefined) return;
  const updated = await input.store.setAgentRunSilentSince(run, null);
  if (updated) await input.publish({ type: "agent_run.updated", run: updated });
}

async function saveSilenceReason(
  input: SilentRunSweepInput,
  run: AgentRun,
  turnEnd: ActivityReadout["turnEnd"],
): Promise<AgentRun | undefined> {
  return turnEnd && input.store.endReasons.save(run, toRunEndReason(turnEnd, toTimestamp(new Date(input.now))));
}

/**
 * Marks the run silent (once per silent period) and records its idle milestone. The milestone key
 * includes the last T3 event that began the period, so repeated sweeps in one period record nothing
 * new, while a run that recovers and goes silent again gets a second milestone. The thread's last error
 * or message is stored as the run's end reason (#BIT-459).
 */
async function confirmSilence(input: SilentRunSweepInput, run: AgentRun, readout: ActivityReadout): Promise<void> {
  const { lastEventAt } = readout.activity;
  if (run.silentSince === undefined) {
    const silent = await input.store.setAgentRunSilentSince(run, input.now);
    const updated = silent && ((await saveSilenceReason(input, silent, readout.turnEnd)) ?? silent);
    if (updated) await input.publish({ type: "agent_run.updated", run: updated });
  }
  const alert: RunStuck = {
    reason: "idle",
    summary: "No T3 events while the run is running",
    lines: [`Last event: ${lastEventAt}`],
    since: lastEventAt,
  };
  const milestone = await input.store.milestones.saveStuck({
    run,
    detail: { kind: "stuck", ...alert },
    now: input.now,
  });
  if (milestone) await input.publish({ type: "run_milestone.saved", milestone });
}
