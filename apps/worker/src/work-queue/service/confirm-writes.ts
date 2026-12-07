import { taskCode, type WorkQueue, type WorkQueueEntry } from "@bitig/core";
import { actorOptions, clock, newId } from "./common";
import { queueUmbrellaTitle, type QueuedLane } from "./lanes";
import type { PlanContext } from "./plan-context";
import type { ConfirmWrites } from "./rollback";
import type { WorkQueueActor, WorkQueueServiceDeps, WorkQueueUmbrellaView } from "./types";

/** Label on every queue umbrella task. */
const WORK_QUEUE_LABEL = "work-queue";

interface Confirmation {
  readonly context: PlanContext;
  readonly actor: WorkQueueActor;
  readonly writes: ConfirmWrites;
}

/** Creates the lane's umbrella task and moves the lane's tasks under it, recording each write. */
export async function createUmbrella(
  deps: WorkQueueServiceDeps,
  lane: QueuedLane,
  { context, actor, writes }: Confirmation,
): Promise<WorkQueueUmbrellaView> {
  const { storage } = deps.t3;
  const laneTasks = lane.tasks.map((queued) => queued.task);
  const umbrella = await storage.saveTask(
    {
      projectId: lane.projectId,
      title: queueUmbrellaTitle(laneTasks, context.codesByTaskId),
      description: `Queue umbrella for ${lane.tasks.map((queued) => `#${queued.code}`).join(", ")}, created from the dashboard work queue.`,
      labels: [WORK_QUEUE_LABEL],
    },
    actorOptions(actor),
  );
  writes.umbrellaIds.push(umbrella.id);
  for (const { task } of lane.tasks) {
    await storage.updateTask(task.id, { parentId: umbrella.id }, actorOptions(actor));
    writes.attachedTaskIds.push(task.id);
  }
  const umbrellaCode = taskCode(umbrella, context.projectsById.get(lane.projectId));
  return {
    projectId: lane.projectId,
    taskId: umbrella.id,
    ...(umbrellaCode !== undefined ? { code: umbrellaCode } : {}),
    title: umbrella.title,
    children: lane.tasks.map((queued) => queued.code),
  };
}

interface QueueWrite {
  readonly prompt: string;
  readonly actor: WorkQueueActor;
  readonly lanes: readonly QueuedLane[];
  readonly umbrellas: readonly WorkQueueUmbrellaView[];
  readonly writes: ConfirmWrites;
}

/** Writes the queue and its entries in plan order, then activates it. */
export async function createActiveQueue(
  deps: WorkQueueServiceDeps,
  { prompt, actor, lanes, umbrellas, writes }: QueueWrite,
): Promise<{ queue: WorkQueue; entries: WorkQueueEntry[] }> {
  const now = clock(deps);
  const queue = await deps.queueStore.createQueue({ id: newId(deps), createdBy: actor.id, prompt, now });
  writes.queueId = queue.id;
  const umbrellaIdByProject = new Map(umbrellas.map((umbrella) => [umbrella.projectId, umbrella.taskId]));
  const queuedTasks = lanes.flatMap((lane) => lane.tasks.map((queued) => ({ lane: lane.projectId, queued })));
  const entries: WorkQueueEntry[] = [];
  for (const [position, { lane, queued }] of queuedTasks.entries()) {
    const entry = await deps.queueStore.addEntry({
      id: newId(deps),
      queueId: queue.id,
      taskId: queued.task.id,
      position,
      lane,
      resolvedSelection: queued.selection,
      umbrellaTaskId: umbrellaIdByProject.get(lane) ?? null,
      now,
    });
    writes.entryIds.push(entry.id);
    entries.push(entry);
  }
  return { queue: await deps.queueStore.transitionQueue(queue.id, "active", now), entries };
}
