import { pickAvailableModel, type AgentRun, type AgentRunProviderVisit } from "@bitig/core";
import { UNKNOWN_RESET_MS } from "./constants";
import { currentTime, isPlaced, iso, requireHuman, reread, type FailoverDeps, type PlacedRun } from "./deps";
import { executeLeasedContinuation, performContinuation } from "./execute";
import { leasePicked } from "./lease-picked";
import { loadPickInput } from "./picking";
import { selectionOf } from "./visits";

/**
 * Picks up a run paused until the nearest provider reset (#BIT-299). The provider it was on stays
 * first while it is available again; otherwise the chain is walked at the run's level and one up.
 * The run continues in place (or through the relaunch fallback), or waits again until the next
 * reset when the ledger still blocks every provider, e.g. because another task hit a limit meanwhile.
 */
async function resumePausedRun(
  deps: FailoverDeps,
  run: PlacedRun,
  { left, projectId, now }: { left: AgentRunProviderVisit; projectId: string; now: number },
): Promise<AgentRun> {
  const pickInput = await loadPickInput(deps, run, projectId, now);
  if (!pickInput) {
    await requireHuman(
      deps,
      run.taskId,
      `Bitig cannot resume the paused run: its level is unknown, so no equivalent model can be picked. ` +
        "Pick a model, then resume the task.",
    );
    return (await deps.store.claimAgentRunFailover(run, { state: "failed", resumeAt: null }, now)) ?? reread(deps, run);
  }
  const picked = pickAvailableModel({ ...pickInput, preferred: selectionOf(left) });
  if (!picked.available) {
    const resumeAt = picked.until ?? iso(now + UNKNOWN_RESET_MS);
    return (await deps.store.claimAgentRunFailover(run, { resumeAt }, now)) ?? reread(deps, run);
  }
  const leased = await leasePicked(deps, run, picked, now);
  if (!leased) return reread(deps, run);
  return executeLeasedContinuation(deps, leased, now);
}

function isDue(run: AgentRun, now: number): boolean {
  return run.state === "limited" && Boolean(run.resumeAt) && Date.parse(run.resumeAt ?? "") <= now;
}

/**
 * Acts on a `limited` run whose `resumeAt` has passed: sends its scheduled retry or switch, repeats
 * one whose lease expired, or resumes a run that waited for every provider to come back (its last
 * provider has been left). A run whose task waits on a person or is no longer in progress is left alone.
 */
export async function resumeLimitedRun(deps: FailoverDeps, run: AgentRun): Promise<AgentRun> {
  const now = currentTime(deps);
  if (!isDue(run, now)) return run;
  const target = run.providerHistory?.at(-1);
  if (!target) return run;
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress" || task.needsHuman) return run;
  if (!target.leftAt) return performContinuation(deps, run, now);
  if (!isPlaced(run)) return run;
  return resumePausedRun(deps, run, { left: target, projectId: task.projectId, now });
}
