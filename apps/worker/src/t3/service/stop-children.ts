import {
  type AgentRun,
  isActiveAgentRunState,
  NotFoundError,
  resolveTaskRef,
  type StopUmbrellaChildrenResponse,
} from "@bitig/core";
import { recordRunSummary } from "../run-milestones";
import { claimChildEnd } from "./child-state";
import { currentTime, publishRun, type T3ServiceDeps } from "./deps";
import { interruptRunThread } from "./run-actions";
import { afterRunStateChange } from "./run-state";

async function listActiveChildRuns(deps: T3ServiceDeps, parentTaskId: string): Promise<AgentRun[]> {
  const [childRows, allRuns] = await Promise.all([
    deps.store.listAgentRunChildren(parentTaskId),
    deps.store.listAgentRuns(),
  ]);
  const candidateIds = new Set([
    ...childRows.filter((row) => row.state === "running").map((row) => row.childTaskId),
    ...allRuns
      .filter((run) => run.parentTaskId === parentTaskId && isActiveAgentRunState(run.state))
      .map((run) => run.taskId),
  ]);
  const activeRuns: AgentRun[] = [];
  for (const childId of candidateIds) {
    const run = await deps.store.getAgentRunByTaskId(childId);
    if (run && isActiveAgentRunState(run.state)) activeRuns.push(run);
  }
  return activeRuns;
}

async function stopChildRun(deps: T3ServiceDeps, run: AgentRun, now: number): Promise<AgentRun> {
  await deps.store.requests.cancel(run.taskId, now);
  if (run.state !== "offline") await interruptRunThread(deps, run, now);
  const stoppedRun = (await deps.store.updateAgentRunState(run.taskId, { state: "stopped", now })) ?? run;
  await publishRun(deps, stoppedRun);
  await recordRunSummary(deps, stoppedRun);
  return stoppedRun;
}

/**
 * Stops every active child T3 session running under `parentTaskRef` in a single coordinated
 * batch transition (#BIT-191).
 */
export async function stopAllUmbrellaChildren(
  deps: T3ServiceDeps,
  parentTaskRef: string,
): Promise<StopUmbrellaChildrenResponse> {
  const now = currentTime(deps);
  const parentTaskId = await resolveTaskRef(deps.storage, parentTaskRef);
  const parentTask = await deps.storage.getTask(parentTaskId);
  if (!parentTask) {
    throw new NotFoundError("task", parentTaskId);
  }

  const stopped: { existing: AgentRun; updated: AgentRun }[] = [];
  for (const run of await listActiveChildRuns(deps, parentTask.id)) {
    stopped.push({ existing: run, updated: await stopChildRun(deps, run, now) });
  }
  const endChild = (run: AgentRun) =>
    claimChildEnd(deps, { parentTaskId: parentTask.id, childTaskId: run.taskId }, { state: "stopped", run, now });

  // Claim all except the final child row first so the final `afterRunStateChange` sees the full
  // batch ended and hands back once.
  for (const { updated } of stopped.slice(0, -1)) {
    await endChild(updated);
  }
  const last = stopped.at(-1);
  if (last) {
    await afterRunStateChange(deps, last.existing, last.updated);
    // Claims nothing when the handback already ended the row.
    await endChild(last.updated);
  }

  return {
    stoppedTaskIds: stopped.map(({ existing }) => existing.taskId),
  };
}
