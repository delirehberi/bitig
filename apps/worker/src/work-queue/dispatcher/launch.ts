import type { WorkQueue, WorkQueueEntry } from "@bitig/core";
import { UNKNOWN_RESET_MS } from "../../failover/continue";
import {
  ProvidersUnavailableError,
  ignoreMissingT3Table,
  recordLaunchProviderLimitIfNeeded,
} from "../../t3/provider-availability";
import { launchTaskInT3 } from "../../t3/service";
import { classifyLaunchError, formatAllProvidersAtLimit } from "../provider-wait";
import { now, WorkQueueHeldError, type WorkQueueDispatchDeps } from "./context";
import { runningEntry, updateEntry } from "./entries";
import { pauseForExpiredSignIn } from "./pause";
import { releaseWorkQueueReservation } from "./reservations";

export interface LaunchAttempt {
  readonly queue: WorkQueue;
  readonly entry: WorkQueueEntry;
  readonly targetId: string;
  readonly hostId: string | undefined;
  readonly startedUmbrellas: Set<string>;
  readonly retriedAfterLimit?: boolean | undefined;
}

type Outcome = "continue" | "paused";

/** Whether health rows now exist, so one more attempt can pick another provider. */
async function canRetryOnAnotherProvider(
  deps: WorkQueueDispatchDeps,
  { hostId }: { hostId: string },
  { recorded, at }: { recorded: unknown; at: number },
): Promise<boolean> {
  if (recorded) return true;
  const activeHealth = await ignoreMissingT3Table(
    deps.t3.store.providerFailover.listActiveProviderHealth(hostId, at),
    [],
  );
  return activeHealth.length > 0;
}

async function handleUsageLimit(
  deps: WorkQueueDispatchDeps,
  attempt: LaunchAttempt,
  { error, at, resetAt }: { error: unknown; at: number; resetAt: string | undefined },
): Promise<Outcome> {
  const { entry, hostId } = attempt;
  const selection = entry.umbrellaTaskId ? undefined : entry.resolvedSelection;
  const recorded = await recordLaunchProviderLimitIfNeeded(deps.t3.store, {
    hostId,
    providerInstanceId: selection?.providerInstanceId,
    model: selection?.model,
    error,
    now: at,
  });
  if (!attempt.retriedAfterLimit && hostId && (await canRetryOnAnotherProvider(deps, { hostId }, { recorded, at }))) {
    return launchQueueEntry(deps, { ...attempt, retriedAfterLimit: true });
  }
  const until = resetAt ?? new Date(at + UNKNOWN_RESET_MS).toISOString();
  await updateEntry(deps, entry, "waiting", formatAllProvidersAtLimit(until));
  return "continue";
}

async function handleLaunchError(
  deps: WorkQueueDispatchDeps,
  attempt: LaunchAttempt,
  error: unknown,
): Promise<Outcome> {
  const { queue, entry, targetId } = attempt;
  const message = error instanceof Error ? error.message : String(error);
  await releaseWorkQueueReservation(deps, targetId);
  if (error instanceof ProvidersUnavailableError) {
    // Every provider at the task's level is unavailable on this host; the next dispatch retries.
    await updateEntry(deps, entry, "waiting", formatAllProvidersAtLimit(error.until));
    return "continue";
  }
  if (error instanceof WorkQueueHeldError) {
    await updateEntry(deps, entry, "waiting", message);
    return "continue";
  }
  const at = now(deps);
  const selection = entry.umbrellaTaskId ? undefined : entry.resolvedSelection;
  const classified = classifyLaunchError(message, selection, new Date(at));
  if (classified.class === "provider_sign_in") {
    await pauseForExpiredSignIn(deps, queue, { entry, at });
    return "paused";
  }
  if (classified.class === "usage_limit") {
    return handleUsageLimit(deps, attempt, { error, at, resetAt: classified.resetAt });
  }
  const failed = await runningEntry(deps, entry);
  await updateEntry(deps, failed, "failed", `Launch failed: ${message}`);
  console.error("work queue launch failed", { queueId: queue.id, entryId: entry.id, error });
  return "continue";
}

export async function launchQueueEntry(deps: WorkQueueDispatchDeps, attempt: LaunchAttempt): Promise<Outcome> {
  const { queue, targetId, startedUmbrellas } = attempt;
  let entry = attempt.entry;
  try {
    if (entry.state === "waiting") entry = await updateEntry(deps, entry, "ready");
    const result = await launchTaskInT3(deps.t3, {
      taskRef: targetId,
      workspaceStrategy: "worktree",
      actor: queue.createdBy,
      ...(entry.umbrellaTaskId ? {} : (entry.resolvedSelection ?? {})),
    });
    if (entry.umbrellaTaskId) startedUmbrellas.add(targetId);
    else if (result.run.state !== "queued") await runningEntry(deps, entry);
    return "continue";
  } catch (error) {
    return handleLaunchError(deps, { ...attempt, entry }, error);
  }
}
