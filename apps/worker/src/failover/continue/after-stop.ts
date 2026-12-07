import type { AgentRun, AgentRunState } from "@bitig/core";
import { currentTime, isPlaced, requireHuman, type FailoverDeps, type PlacedRun } from "./deps";
import { leaveProvider } from "./leave-provider";
import { classifyStop, isFailoverClass } from "./stop";
import {
  readStoppedVisit,
  restartSession,
  scheduleRetry,
  type Stopped,
} from "./stopped-run";

const STOPPED_STATES: ReadonlySet<AgentRunState> = new Set(["failed", "stopped"]);

type FailoverClass = "usage_limit" | "transient" | "provider_entity_not_found";

/** The stop and project when failover or the credit notice applies to this run. */
async function actionableStop(
  deps: FailoverDeps,
  run: PlacedRun,
  { stopText, now }: { stopText: string | undefined; now: number },
) {
  const stop = classifyStop(run, stopText, now);
  if (!stop || (!isFailoverClass(stop.class) && stop.class !== "credit")) return undefined;
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress" || task.needsHuman) return undefined;
  return { stop, projectId: task.projectId };
}

/** The same-model attempts that come before leaving a provider: one retry, or one fresh session. */
async function retryOnSameModel(
  deps: FailoverDeps,
  run: PlacedRun,
  { stopClass, stopped }: { stopClass: FailoverClass; stopped: Stopped },
): Promise<{ run: AgentRun | undefined } | undefined> {
  if (stopClass === "transient" && !stopped.visit.retriedAt) {
    return { run: await scheduleRetry(deps, run, stopped) };
  }
  if (stopClass !== "provider_entity_not_found" || stopped.visit.freshSession) return undefined;
  const readout = await deps.runtime.readRun({ hostId: run.hostId, sessionId: run.threadId });
  return readout.failedOnResume ? { run: await restartSession(deps, run, stopped) } : undefined;
}

/**
 * Handles a run that just stopped. Resolves to the run when failover took it over, so the caller
 * skips the normal stop handling (work-queue failure, umbrella hand-back), or `undefined` when the
 * normal stop handling applies: other stops, `credit` (which asks a person), `provider_sign_in`
 * (the existing reconnect path), and every case that ends with `needsHuman`.
 */
export async function continueAfterStop(
  deps: FailoverDeps,
  run: AgentRun,
  stopText: string | undefined,
): Promise<AgentRun | undefined> {
  if (!STOPPED_STATES.has(run.state) || !isPlaced(run)) return undefined;
  const now = currentTime(deps);
  const actionable = await actionableStop(deps, run, { stopText, now });
  if (!actionable) return undefined;
  const { stop, projectId } = actionable;
  const stopClass = stop.class;
  if (!isFailoverClass(stopClass)) {
    await requireHuman(deps, run.taskId, `${stop.message} Add credit or pick another model, then resume the task.`);
    return undefined;
  }

  const stopped = await readStoppedVisit(deps, run, now);
  if (!stopped) return undefined;
  const retried = await retryOnSameModel(deps, run, { stopClass, stopped });
  if (retried) return retried.run;

  return leaveProvider(deps, run, { stop: { ...stop, class: stopClass }, stopped, projectId });
}
