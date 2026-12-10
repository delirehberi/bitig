import { isActiveAgentRunState, NotFoundError, type T3ThreadListItem } from "@bitig/core";
import { compositeThreadKey, currentTime, type T3ServiceDeps } from "./deps";
import { connectT3Host } from "./connection";
import { readLiveHosts, type LiveHosts } from "./live-hosts";
import { findOrphanSiblingTaskId, type OrphanSiblingContext } from "./orphan-siblings";
import { listedThreadState } from "./thread-state";

/** An orphan sibling not updated for this long counts as stale and is settled even while listed as active (#BIT-439). */
export const ORPHAN_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

interface OrphanScope {
  readonly hosts: LiveHosts;
  readonly context: OrphanSiblingContext;
  readonly trackedKeys: ReadonlySet<string>;
}

/** Reads every live host and the stored runs, tasks, and projects the orphan classifier compares against. */
async function readOrphanScope(deps: T3ServiceDeps, now: number): Promise<OrphanScope> {
  const [connections, runs, tasks, projects] = await Promise.all([
    deps.store.listConnections(),
    deps.store.listAgentRuns(),
    deps.storage.getTasks(),
    deps.storage.getProjects(),
  ]);
  const hosts = await readLiveHosts(deps, connections, runs, now);
  return {
    hosts,
    context: {
      runs,
      tasksById: new Map(tasks.map((task) => [task.id, task])),
      projectsById: new Map(projects.map((project) => [project.id, project])),
    },
    trackedKeys: new Set(runs.map((run) => compositeThreadKey(run.hostId, run.threadId))),
  };
}

function isStaleThread(updatedAt: string | undefined, now: number): boolean {
  if (!updatedAt) return false;
  const updatedMs = Date.parse(updatedAt);
  return Number.isFinite(updatedMs) && now - updatedMs > ORPHAN_STALE_AFTER_MS;
}

/** Idle or completed orphans are settled at once; an active one only once it has gone stale (#BIT-439). */
export function isSettleableOrphan(thread: T3ThreadListItem, now: number): boolean {
  if (!isActiveAgentRunState(listedThreadState(thread))) return true;
  return isStaleThread(thread.updatedAt, now);
}

async function settleHostThread(deps: T3ServiceDeps, hostId: string, threadId: string, now: number): Promise<void> {
  const mcpClient = await connectT3Host(deps, hostId, now);
  await mcpClient.settleThread(threadId);
}

/**
 * Settles one untracked orphan sibling the operator chose in Active Sessions (#BIT-439). Only a
 * thread that currently classifies as an orphan sibling is settled; anything else is not found.
 */
export async function settleOrphanSession(deps: T3ServiceDeps, hostId: string, threadId: string): Promise<void> {
  const now = currentTime(deps);
  const scope = await readOrphanScope(deps, now);
  const thread = scope.hosts.byId.get(hostId)?.threadsById.get(threadId);
  const isOrphan =
    thread !== undefined &&
    !scope.trackedKeys.has(compositeThreadKey(hostId, threadId)) &&
    findOrphanSiblingTaskId(hostId, thread, scope.context) !== undefined;
  if (!isOrphan) throw new NotFoundError("t3_thread", threadId);
  await settleHostThread(deps, hostId, threadId, now);
}

/**
 * Cron pass: while a tracked run is active, settles its idle, completed, or stale orphan siblings
 * (#BIT-439). A thread that fails to settle is logged and does not stop the rest.
 */
export async function settleIdleOrphanSiblings(deps: T3ServiceDeps): Promise<void> {
  const now = currentTime(deps);
  const scope = await readOrphanScope(deps, now);
  for (const [hostId, host] of scope.hosts.byId) {
    for (const thread of host.threadsById.values()) {
      if (scope.trackedKeys.has(compositeThreadKey(hostId, thread.threadId))) continue;
      if (findOrphanSiblingTaskId(hostId, thread, scope.context) === undefined) continue;
      if (!isSettleableOrphan(thread, now)) continue;
      await settleHostThread(deps, hostId, thread.threadId, now).catch((error: unknown) => {
        console.error("settling orphan sibling thread failed", { hostId, threadId: thread.threadId, error });
      });
    }
  }
}
