import { defaultIdGenerator, type AgentRun, type WorkQueueEntry } from "@bitig/core";
import { D1WorkQueueStore } from "@bitig/storage-d1";
import type { T3ServiceDeps } from "../../t3/service";
import { formatAllProvidersAtLimit } from "../provider-wait";
import {
  activeRun,
  HOST_CAP_REASON_PREFIX,
  isFailedQueuedLaunch,
  RESERVED_PREFIX,
  SIGN_IN_EXPIRED_REASON,
  WorkQueueCapReachedError,
  WorkQueueHeldError,
  type QueueLaunch,
} from "./context";
import { checkWorkQueueLaunch } from "./hold";
import { insertSlotReservation } from "./reserve-sql";

interface Reservation {
  runId: string;
  clientRequestId: string;
  existing: AgentRun | undefined;
}

async function signedInHost(deps: T3ServiceDeps, projectId: string) {
  const mapping = await deps.store.getProjectMapping(projectId);
  const connection = await deps.store.getConnection(mapping?.hostId ?? undefined);
  if (!mapping || !connection) throw new WorkQueueHeldError("Project has no connected T3 host");
  if (connection.expiresAt <= (deps.now?.() ?? Date.now())) {
    throw new WorkQueueHeldError(SIGN_IN_EXPIRED_REASON);
  }
  return { mapping, connection };
}

/** A run this entry already started, or its own unconsumed reservation. */
function reusableRun(
  existing: AgentRun | undefined,
  { entry, marker, clientRequestId }: { entry: WorkQueueEntry; marker: string; clientRequestId: string },
): Reservation | undefined {
  if (!existing) return undefined;
  if (existing.threadId === marker) return { runId: existing.id, clientRequestId, existing: undefined };
  if (Date.parse(existing.startedAt) < Date.parse(entry.createdAt) || isFailedQueuedLaunch(existing)) {
    return undefined;
  }
  return { runId: existing.id, clientRequestId, existing };
}

/** The reservation was not written: someone else holds it, the task is running, or the host is full. */
async function refusedReservation(
  deps: T3ServiceDeps,
  taskId: string,
  { marker, clientRequestId, cap }: { marker: string; clientRequestId: string; cap: number },
): Promise<Reservation> {
  const concurrent = await deps.store.getAgentRunByTaskId(taskId);
  if (concurrent?.threadId === marker) return { runId: concurrent.id, clientRequestId, existing: undefined };
  if (concurrent && activeRun(concurrent)) {
    throw new WorkQueueHeldError(
      concurrent.state === "limited"
        ? formatAllProvidersAtLimit(concurrent.resumeAt)
        : `Task already has an active run (${concurrent.state})`,
    );
  }
  throw new WorkQueueCapReachedError(`${HOST_CAP_REASON_PREFIX} (${String(cap)}) reached`);
}

function requestId({ entry, umbrella }: QueueLaunch): string {
  return `wq:${entry.id}${!umbrella && entry.umbrellaTaskId ? ":child" : ""}`;
}

/** Reserve in the run table so competing Worker isolates see the same host occupancy. */
export async function reserveWorkQueueLaunch(deps: T3ServiceDeps, taskId: string): Promise<Reservation | undefined> {
  const checked = await checkWorkQueueLaunch(deps, taskId);
  if (!checked) return undefined;
  const { context, launch } = checked;
  const { entry, umbrella } = launch;
  const { mapping, connection } = await signedInHost(deps, entry.lane);
  const clientRequestId = requestId(launch);
  const marker = `${RESERVED_PREFIX}${clientRequestId}`;
  const reusable = reusableRun(await deps.store.getAgentRunByTaskId(taskId), { entry, marker, clientRequestId });
  if (reusable) return reusable;
  const at = deps.now?.() ?? Date.now();
  const runId = defaultIdGenerator();
  // A child's own umbrella is about to wait on it, so the umbrella's slot passes to the child.
  const launchingUmbrellaId = !umbrella && entry.umbrellaTaskId ? entry.umbrellaTaskId : "";
  const cap = await new D1WorkQueueStore(context.db, context.orgId).getHostMaxParallelRuns(connection.id);
  const result = await insertSlotReservation({
    context,
    entry,
    queueId: launch.queue.id,
    runId,
    taskId,
    connection,
    t3ProjectId: mapping.t3ProjectId,
    marker,
    launchingUmbrellaId,
    cap,
    at,
  });
  if (!result.meta.changes) return refusedReservation(deps, taskId, { marker, clientRequestId, cap });
  return { runId, clientRequestId, existing: undefined };
}
