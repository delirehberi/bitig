import { actorOptions, clock } from "./common";
import type { WorkQueueActor, WorkQueueServiceDeps } from "./types";

export interface ConfirmWrites {
  readonly umbrellaIds: string[];
  readonly attachedTaskIds: string[];
  readonly entryIds: string[];
  queueId?: string;
}

type Attempt = (step: string, work: () => Promise<unknown>) => Promise<void>;

async function cancelWrittenQueue(deps: WorkQueueServiceDeps, writes: ConfirmWrites, attempt: Attempt) {
  const now = clock(deps);
  for (const entryId of writes.entryIds) {
    await attempt("cancel entry", () => deps.queueStore.transitionEntry(entryId, { to: "cancelled", now }));
  }
  const queueId = writes.queueId;
  if (queueId !== undefined) {
    await attempt("cancel queue", () => deps.queueStore.transitionQueue(queueId, "cancelled", now));
  }
}

async function removeUmbrellas(
  deps: WorkQueueServiceDeps,
  { writes, actor, attempt }: { writes: ConfirmWrites; actor: WorkQueueActor; attempt: Attempt },
) {
  const { storage } = deps.t3;
  for (const taskId of writes.attachedTaskIds) {
    await attempt("detach task", () => storage.updateTask(taskId, { parentId: null }, actorOptions(actor)));
  }
  for (const umbrellaId of writes.umbrellaIds) {
    await attempt("delete umbrella", () => storage.deleteTask(umbrellaId, actorOptions(actor)));
  }
}

/**
 * Best-effort undo for a confirm that failed part-way (D1 has no transaction
 * spanning these writes). Each step is attempted; a failing step is logged and
 * the remaining steps still run. Approvals and manual profiles are kept: they
 * are the person's own decisions and stay valid without the queue.
 */
export async function rollBackConfirm(
  deps: WorkQueueServiceDeps,
  writes: ConfirmWrites,
  actor: WorkQueueActor,
): Promise<void> {
  const attempt = async (step: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work();
    } catch (error: unknown) {
      console.error("rolling back a failed work queue confirm", { step, queueId: writes.queueId, error });
    }
  };
  await cancelWrittenQueue(deps, writes, attempt);
  await removeUmbrellas(deps, { writes, actor, attempt });
}
