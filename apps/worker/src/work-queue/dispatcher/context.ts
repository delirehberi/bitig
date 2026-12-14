import { env } from "cloudflare:workers";
import {
  isActiveAgentRunState,
  type AgentRun,
  type WorkQueue,
  type WorkQueueEntry,
  type WorkQueueEntryState,
} from "@bitig/core";
import { D1WorkQueueStore } from "@bitig/storage-d1";
import type { T3ServiceDeps } from "../../t3/service";

export const RESERVED_PREFIX = "wq-reserved:";
export const SIGN_IN_EXPIRED_REASON = "T3 sign-in expired; reconnect before resuming the queue";
export const HOST_CAP_REASON_PREFIX = "Host parallel run cap";
export const TERMINAL_ENTRIES = new Set<WorkQueueEntryState>(["done", "failed", "skipped", "cancelled"]);
export const FINISHED_TASKS = new Set(["done", "archived"]);

export interface WorkQueueContext {
  db: D1Database;
  orgId: string;
}

export interface WorkQueueDispatchDeps extends WorkQueueContext {
  t3: T3ServiceDeps;
  signal?: AbortSignal | undefined;
}

export interface QueueLaunch {
  queue: WorkQueue;
  entry: WorkQueueEntry;
  umbrella: boolean;
}

export class WorkQueueHeldError extends Error {
  override readonly name: string = "WorkQueueHeldError";
}

/** The host already runs `maxParallelRuns` sessions; the launch waits for a free slot. */
export class WorkQueueCapReachedError extends WorkQueueHeldError {
  override readonly name = "WorkQueueCapReachedError";
}

/**
 * Existing REST/MCP callers share the Workers binding; explicit context is used by cron/tests.
 * `T3D1Store` is organisation-scoped, so its connections carry the caller's organisation id.
 */
export async function workQueueContext(deps: T3ServiceDeps): Promise<WorkQueueContext | undefined> {
  if (deps.workQueue) return deps.workQueue;
  const table = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_queues'",
  ).first();
  if (!table) return undefined;
  const connections = await deps.store.listConnections();
  const connection = connections[0];
  return connection ? { db: env.DB, orgId: connection.orgId } : undefined;
}

export function queueStore(deps: WorkQueueDispatchDeps): D1WorkQueueStore {
  return new D1WorkQueueStore(deps.db, deps.orgId);
}

export function now(deps: WorkQueueDispatchDeps): number {
  deps.signal?.throwIfAborted();
  return deps.t3.now?.() ?? Date.now();
}

export function ownsRun(entry: WorkQueueEntry, run: AgentRun | undefined): run is AgentRun {
  return run !== undefined && Date.parse(run.startedAt) >= Date.parse(entry.createdAt);
}

export function activeRun(run: AgentRun): boolean {
  return isActiveAgentRunState(run.state) || run.state === "offline";
}

export function isFailedQueuedLaunch(run: AgentRun | undefined): boolean {
  return Boolean(run && run.threadId.startsWith("queued:") && run.state === "failed");
}
