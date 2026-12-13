import type { AgentRun, T3RunsLiveResponse } from "@bitig/core";
import { buildActiveSessions } from "./active-sessions";
import { currentTime, type T3ServiceDeps } from "./deps";
import { readLiveHosts } from "./live-hosts";
import { refuseSilentSameTaskHelpers } from "./orchestration-integrity";
import { drainAllQueuedT3Runs } from "./queued-dispatch";
import { reconcileRun } from "./run-reconcile";
import { attachOrEscalateUntrackedChildren } from "./untracked-child";

/**
 * Active runs go first (freeing finished host slots), then due `limited` runs (reclaiming slots),
 * then umbrella runs waiting on child tasks so they see their children's reconciled state (#BIT-141, #BIT-189, #BIT-300).
 */
function sortForReconcile(runs: readonly AgentRun[]): AgentRun[] {
  const rank = (run: AgentRun) => (run.waitingForTaskId ? 2 : Number(run.state === "limited"));
  return runs.toSorted((a, b) => rank(a) - rank(b));
}

/**
 * Syncs and lists T3 agent runs and active project sessions across all connected hosts in the
 * organisation (#BIT-126, #BIT-147).
 */
export async function listT3RunsLive(deps: T3ServiceDeps): Promise<T3RunsLiveResponse> {
  const now = currentTime(deps);
  await drainAllQueuedT3Runs(deps);

  const [connections, existingRuns, mappings, projectThreads] = await Promise.all([
    deps.store.listConnections(),
    deps.store.listAgentRuns(),
    deps.store.listProjectMappings(),
    deps.store.listProjectThreads(),
  ]);
  if (existingRuns.length === 0 && mappings.length === 0) {
    return { runs: [], activeSessions: [] };
  }

  const hosts = await readLiveHosts(deps, connections, existingRuns, now);
  const tasksById = new Map((await deps.storage.getTasks()).map((task) => [task.id, task]));
  const reconciledById = new Map<string, AgentRun>();
  for (const run of sortForReconcile(existingRuns)) {
    reconciledById.set(run.id, await reconcileRun(deps, run, { hosts, tasksById, now }));
  }
  const reconciledRuns = existingRuns.map((run) => reconciledById.get(run.id) ?? run);
  const projectsById = new Map((await deps.storage.getProjects()).map((project) => [project.id, project]));
  await refuseSilentSameTaskHelpers(deps, { runs: reconciledRuns, tasksById, projectsById, hosts });
  const attached = await attachOrEscalateUntrackedChildren(deps, {
    runs: reconciledRuns,
    tasksById,
    projectsById,
    hosts,
  });
  const runs = attached ? await deps.store.listAgentRuns() : reconciledRuns;

  return {
    runs,
    activeSessions: buildActiveSessions({ runs, tasksById, projectsById, hosts, mappings, projectThreads }),
    umbrellaChildren: await deps.store.listAllAgentRunChildren(),
    hostErrors: hosts.errors,
  };
}
