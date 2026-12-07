import { createOrgRunProfileRouter, suggestTaskRunProfile, type T3ServiceDeps } from "../../t3/service";
import type { WorkQueueActor, WorkQueueRoutingSummary, WorkQueueServiceDeps } from "./types";

/** Upper bound for the whole "route unprofiled tasks" phase of a plan request. */
const WORK_QUEUE_ROUTING_TIMEOUT_MS = 10_000;

export interface RouteTasksOptions {
  readonly actor: WorkQueueActor;
  readonly cache?: Cache | undefined;
  readonly signal?: AbortSignal | undefined;
}

function countFailures(
  outcomes: readonly PromiseSettledResult<Awaited<ReturnType<typeof suggestTaskRunProfile>>>[],
  taskIds: readonly string[],
): number {
  let failed = 0;
  outcomes.forEach((outcome, index) => {
    if (outcome.status === "rejected") {
      failed += 1;
      console.error("routing a work queue task failed", { taskId: taskIds[index], error: outcome.reason as unknown });
      return;
    }
    if (outcome.value.suggestionFailure) failed += 1;
  });
  return failed;
}

export const ROUTING_NOT_ATTEMPTED: WorkQueueRoutingSummary = { enabled: false, attempted: 0, failed: 0 };

/**
 * Asks the organisation's AI router for a profile for each unprofiled task, in
 * parallel. Suggestions are stored with source `router`; `suggestTaskRunProfile`
 * never overwrites a `manual` or `agent` profile. A failure only counts: the
 * caller falls back to the project default or the lowest level.
 */
export async function routeUnprofiledTasks(
  deps: WorkQueueServiceDeps,
  taskIds: readonly string[],
  options: RouteTasksOptions,
): Promise<WorkQueueRoutingSummary> {
  const creation = await createOrgRunProfileRouter(deps.t3);
  if (!creation.ok) return ROUTING_NOT_ATTEMPTED;
  if (taskIds.length === 0) return { enabled: true, attempted: 0, failed: 0 };

  // One router instance for the whole batch, so the stored token is decrypted once.
  const routedDeps: T3ServiceDeps = { ...deps.t3, runProfileRouter: creation.router };
  const timeout = AbortSignal.timeout(WORK_QUEUE_ROUTING_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const outcomes = await Promise.allSettled(
    taskIds.map((taskId) =>
      suggestTaskRunProfile(routedDeps, taskId, {
        onlyWhenUnprofiled: true,
        actor: options.actor.id,
        signal,
        ...(options.cache ? { cache: options.cache } : {}),
      }),
    ),
  );
  return { enabled: true, attempted: taskIds.length, failed: countFailures(outcomes, taskIds) };
}
