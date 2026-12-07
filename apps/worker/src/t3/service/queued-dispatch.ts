import { type AgentRun, type Comment, defaultIdGenerator } from "@bitig/core";
import { deliverQueuedMessage } from "./queued-message";
import { deliverQueuedLaunch } from "./queued-launch";
import type { DrainProgress, QueuedDelivery } from "./queued-delivery";
import { resolveOriginatingTaskHostId } from "./originating-host";
import { currentTime, publishRun, type T3ServiceDeps } from "./deps";
import { ifT3Reachable, isQueueableT3Error, resolveActiveT3ConnectionAndClient } from "./connection";
import { omitFalsy } from "../records";
import type { T3McpClient } from "../client/client";

interface DispatchResult {
  run: AgentRun | null;
  dispatched: boolean;
  switchComment?: Comment | undefined;
}

/** Reuses the client of a host, or connects to it. */
async function clientForHost(
  deps: T3ServiceDeps,
  clients: Map<string, T3McpClient>,
  hostId: string | undefined,
  now: number,
): Promise<T3McpClient> {
  const hostKey = hostId ?? "";
  const known = clients.get(hostKey);
  if (known) return known;
  const { store, encryptionKey, fetchFn } = deps;
  const { connection, client } = await resolveActiveT3ConnectionAndClient({
    store,
    encryptionKey,
    hostId,
    fetchFn,
    now,
  });
  clients.set(hostKey, client);
  clients.set(connection.id, client);
  return client;
}

async function dispatchResult(deps: T3ServiceDeps, taskId: string, progress: DrainProgress): Promise<DispatchResult> {
  const { dispatched, switchComment } = progress;
  return {
    run: (await deps.store.getAgentRunByTaskId(taskId)) ?? null,
    dispatched,
    ...omitFalsy({ switchComment }),
  };
}

/** Delivers one claimed request. Resolves `false` when the drain of this task has to stop. */
async function deliverClaimed(
  deps: T3ServiceDeps,
  request: Omit<QueuedDelivery, "mcpClient">,
  connect: () => Promise<T3McpClient>,
): Promise<boolean> {
  const { claimed, now } = request;
  try {
    const delivery = { ...request, mcpClient: await connect() };
    return await (claimed.kind === "launch"
      ? deliverQueuedLaunch(deps, delivery)
      : deliverQueuedMessage(deps, delivery));
  } catch (err) {
    const retryLater = isQueueableT3Error(err);
    await deps.store.requests.finish(claimed, retryLater ? "queued" : "failed", now);
    await publishRun(deps, await deps.store.getAgentRunByTaskId(claimed.task_id));
    if (!retryLater) throw err;
    return false;
  }
}

/**
 * Single-flight dispatcher for a task's queued T3 launch/reply requests (#BIT-161).
 * Claims one request at a time with a lease and token fencing in D1, preserves the original
 * `clientRequestId` across retries, and keeps the request queued when the T3 host is unreachable
 * or its OAuth token is expired.
 */
export async function dispatchQueuedTaskT3Run(
  deps: T3ServiceDeps,
  taskId: string,
  existingMcpClient?: T3McpClient,
): Promise<DispatchResult> {
  const now = currentTime(deps);
  // Only launches wait on the work queue (checked per launch). Messages such as a person's comment
  // are always delivered, so a held or failed queue entry cannot swallow them.
  const initialHostId = await resolveOriginatingTaskHostId(deps, taskId);
  const progress: DrainProgress = { dispatched: false };
  const clients = new Map<string, T3McpClient>();
  if (existingMcpClient) clients.set(initialHostId ?? "", existingMcpClient);
  if (!(await ifT3Reachable(() => clientForHost(deps, clients, initialHostId, now)))) {
    return dispatchResult(deps, taskId, progress);
  }

  for (;;) {
    const stepNow = currentTime(deps);
    const claimed = await deps.store.requests.claim(taskId, defaultIdGenerator(), stepNow);
    if (!claimed) break;

    const hostId = claimed.host_id ?? initialHostId;
    const connect = () => clientForHost(deps, clients, hostId, stepNow);
    if (!(await deliverClaimed(deps, { claimed, hostId, now: stepNow, progress }, connect))) break;
  }
  return dispatchResult(deps, taskId, progress);
}

/** Delivers a request that was just queued, or publishes the queued run while the host is unreachable. */
export async function deliverQueuedRequests(
  deps: T3ServiceDeps,
  taskId: string,
  mcpClient: T3McpClient | undefined,
): Promise<DispatchResult> {
  if (mcpClient) return dispatchQueuedTaskT3Run(deps, taskId, mcpClient);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  await publishRun(deps, run);
  return { run: run ?? null, dispatched: false };
}

export function requirePersistedRun(run: AgentRun | null): AgentRun {
  if (!run) throw new Error("Queued run was not persisted");
  return run;
}

/**
 * Drains all queued task runs/replies for the organisation when their T3 host is reachable (#BIT-161).
 */
export async function drainAllQueuedT3Runs(deps: T3ServiceDeps, existingMcpClient?: T3McpClient): Promise<void> {
  const pendingTaskIds = await deps.store.requests.listPendingTaskIds();
  if (pendingTaskIds.length === 0) {
    return;
  }
  for (const taskId of pendingTaskIds) {
    try {
      await dispatchQueuedTaskT3Run(deps, taskId, existingMcpClient);
    } catch {
      // Non-fatal during background/batch drain; individual task errors surface on direct actions.
    }
  }
}
