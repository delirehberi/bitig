import {
  continueAfterStop,
  continueRunOnModel,
  type FailoverDeps,
  resumeLimitedRun,
  resumeLimitedRunNow,
} from "../../failover/continue";
import { T3AgentRuntime } from "../runtime";
import {
  type AgentRun,
  NotFoundError,
  type T3ModelSelection,
  type T3ProviderHealthResponse,
  type T3ResumeRunResponse,
  type T3TaskRunLiveResponse,
} from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import { ignoreMissingT3Table } from "../provider-availability";
import { dispatchWorkQueuesForT3 } from "../../work-queue/dispatcher";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-forward";
import { createActiveT3McpClient } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { enrichTaskRunLiveResponse } from "./live-status";
import { afterRunStateChange } from "./run-state";

/** Failover through the runtime interface, connecting to a run's host only when a step needs it (#BIT-297). */
function failoverDeps(deps: T3ServiceDeps): FailoverDeps {
  return {
    store: deps.store,
    storage: deps.storage,
    runtime: new T3AgentRuntime((hostId) =>
      createActiveT3McpClient({
        store: deps.store,
        encryptionKey: deps.encryptionKey,
        hostId,
        fetchFn: deps.fetchFn,
        now: deps.now ? deps.now() : Date.now(),
      }),
    ),
    commentAuthor: T3_BITIG_COMMENT_AUTHOR,
    now: deps.now,
  };
}

/**
 * Continues a run that just stopped on a usage limit or a temporary provider error on the next
 * provider (#BIT-297). Resolves to the run when failover took it over. A failing step is logged and
 * the normal stop handling applies.
 */
export async function continueStoppedRun(
  deps: T3ServiceDeps,
  run: AgentRun,
  stopReason: string | undefined,
): Promise<AgentRun | undefined> {
  try {
    const continued = await continueAfterStop(failoverDeps(deps), run, stopReason);
    if (continued && deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: continued }).catch(() => undefined);
    }
    return continued;
  } catch (error) {
    console.error("continuing a stopped run on another provider failed", { taskId: run.taskId, error });
    return undefined;
  }
}

/**
 * A `limited` run is Bitig's until its `resumeAt` (#BIT-297): live T3 state is not read for it.
 * Once due, its scheduled step runs; a step that ends the run goes through the normal stop handling.
 */
export async function reconcileLimitedRun(deps: T3ServiceDeps, run: AgentRun): Promise<AgentRun> {
  let resumed: AgentRun;
  try {
    resumed = await resumeLimitedRun(failoverDeps(deps), run);
  } catch (error) {
    console.error("resuming a limited run failed", { taskId: run.taskId, error });
    return run;
  }
  if (resumed === run || (resumed.state === run.state && resumed.updatedAt === run.updatedAt)) return run;
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: resumed }).catch(() => undefined);
  }
  return afterRunStateChange(deps, run, resumed, undefined, {
    forceWorkQueueDispatch: resumed.resumeAt !== run.resumeAt,
  });
}

/**
 * Implements "Resume now" on a paused or retry-waiting run (#BIT-301). Calls `pickAvailableModel`
 * immediately without waiting for `resumeAt`.
 */
export async function resumeTaskT3RunNow(
  deps: T3ServiceDeps,
  taskRef: string,
): Promise<T3ResumeRunResponse> {
  const task = await deps.storage.getTask(taskRef);
  if (!task) {
    throw new NotFoundError("task", taskRef);
  }
  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  if (!existingRun) {
    throw new NotFoundError("t3_thread", task.id);
  }
  const result = await resumeLimitedRunNow(failoverDeps(deps), existingRun);
  let finalRun = result.run;
  const changed =
    finalRun !== existingRun &&
    (finalRun.state !== existingRun.state ||
      finalRun.updatedAt !== existingRun.updatedAt ||
      finalRun.resumeAt !== existingRun.resumeAt);
  if (changed) {
    if (deps.publishRealtime) {
      await deps.publishRealtime({ type: "agent_run.updated", run: finalRun }).catch(() => undefined);
    }
    finalRun = await afterRunStateChange(deps, existingRun, finalRun, undefined, {
      forceWorkQueueDispatch: result.resumed || finalRun.resumeAt !== existingRun.resumeAt,
    });
  }
  const enriched = await enrichTaskRunLiveResponse(
    deps,
    task.id,
    { run: finalRun, pendingQuestions: [] },
    finalRun.hostId,
  );
  return {
    ...enriched,
    resumed: result.resumed,
    ...(result.message ? { message: result.message } : {}),
  };
}

/**
 * Implements "Continue on …" on a paused or stopped run (#BIT-301): switches/continues onto a
 * confirmed model at the run's level or above.
 */
export async function continueTaskT3RunOnModel(
  deps: T3ServiceDeps,
  taskRef: string,
  selection: T3ModelSelection,
): Promise<T3TaskRunLiveResponse> {
  const task = await deps.storage.getTask(taskRef);
  if (!task) {
    throw new NotFoundError("task", taskRef);
  }
  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  if (!existingRun) {
    throw new NotFoundError("t3_thread", task.id);
  }
  const continued = await continueRunOnModel(failoverDeps(deps), existingRun, selection);
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run: continued }).catch(() => undefined);
  }
  const finalRun = await afterRunStateChange(deps, existingRun, continued, undefined, {
    forceWorkQueueDispatch: true,
  });
  return enrichTaskRunLiveResponse(
    deps,
    task.id,
    { run: finalRun, pendingQuestions: [] },
    finalRun.hostId,
  );
}

/**
 * Lists active (unexpired) provider health entries (`limited` / `degraded`) across the
 * organisation's hosts or for a single host (#BIT-301).
 */
export async function listOrgProviderHealth(
  store: T3D1Store,
  options?: { hostId?: string | undefined; now?: number | undefined },
): Promise<T3ProviderHealthResponse> {
  const now = options?.now ?? Date.now();
  const entries = await ignoreMissingT3Table(
    options?.hostId
      ? store.providerFailover.listActiveProviderHealth(options.hostId, now)
      : store.providerFailover.listAllActiveProviderHealth(now),
    [],
  );
  return { entries };
}

/**
 * Clears provider health entries for a host + provider instance (owner-only, #BIT-301) and nudges
 * work-queue dispatch so queued runs can resume if a slot is open.
 */
export async function clearHostProviderHealth(
  deps: T3ServiceDeps,
  input: { hostId: string; providerInstanceId: string; pool?: string | undefined },
): Promise<void> {
  const host = await deps.store.getConnection(input.hostId);
  if (!host) {
    throw new NotFoundError("t3_host", input.hostId);
  }
  await deps.store.providerFailover.clearProviderHealth(host.id, input.providerInstanceId, input.pool);
  await dispatchWorkQueuesForT3(deps);
}
