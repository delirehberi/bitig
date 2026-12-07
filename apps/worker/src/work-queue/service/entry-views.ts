import { taskCode, type WorkQueue, type WorkQueueEntry } from "@bitig/core";
import type { WorkQueueEntryView, WorkQueueServiceDeps, WorkQueueView } from "./types";

/** Most queues returned by one list call (newest first). */
const WORK_QUEUE_LIST_LIMIT = 50;

export async function decorateEntries(
  deps: WorkQueueServiceDeps,
  entries: readonly WorkQueueEntry[],
): Promise<WorkQueueEntryView[]> {
  if (entries.length === 0) return [];
  const { storage } = deps.t3;
  const [projects, tasks] = await Promise.all([storage.getProjects(), storage.getTasks()]);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  return entries.map((entry) => {
    const task = tasksById.get(entry.taskId);
    const code = task ? taskCode(task, projectsById.get(task.projectId)) : undefined;
    return {
      ...entry,
      ...(code !== undefined ? { taskCode: code } : {}),
      ...(task ? { taskTitle: task.title } : {}),
    };
  });
}

export interface ListWorkQueuesInput {
  /** Also list finished and cancelled queues. */
  readonly includeClosed?: boolean | undefined;
}

export async function listWorkQueues(
  deps: WorkQueueServiceDeps,
  input: ListWorkQueuesInput = {},
): Promise<WorkQueueView[]> {
  const queues = (await deps.queueStore.listQueues({ openOnly: input.includeClosed !== true })).slice(
    0,
    WORK_QUEUE_LIST_LIMIT,
  );
  const entryLists = await Promise.all(queues.map((queue) => deps.queueStore.listEntries(queue.id)));
  const decorated = await decorateEntries(deps, entryLists.flat());
  const byQueue = Map.groupBy(decorated, (entry) => entry.queueId);
  return queues.map((queue) => ({ ...queue, entries: byQueue.get(queue.id) ?? [] }));
}

export async function queueView(deps: WorkQueueServiceDeps, queue: WorkQueue): Promise<WorkQueueView> {
  return { ...queue, entries: await decorateEntries(deps, await deps.queueStore.listEntries(queue.id)) };
}
