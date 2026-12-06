import {
  isTaskBlocked,
  NotFoundError,
  type ParallelBatchCandidate,
  type Project,
  resolveTaskRef,
  type Task,
  type UmbrellaChildItem,
  type UmbrellaChildrenStatusResponse,
} from "@bitig/core";
import { FINISHED_TASK_STATUSES } from "./child-state";
import type { T3ServiceDeps } from "./deps";
import type { SkippedReadyChildSummary } from "./start-children";
import { pickUmbrellaBatch } from "./umbrella-batch";
import { buildChildItem, toReadyBatchItem } from "./umbrella-child-item";
import { listChildTasks } from "./umbrella-child-tasks";
import { loadUmbrellaData, type UmbrellaData } from "./umbrella-data";
import { getUmbrellaLaunchReadiness } from "./umbrella-parent";

interface EvaluatedUmbrellaChildren {
  readonly parentTask: Task;
  readonly projectById: ReadonlyMap<string, Project>;
  readonly picked: readonly ParallelBatchCandidate[];
  readonly skipped: SkippedReadyChildSummary[];
  readonly status: UmbrellaChildrenStatusResponse;
}

function countProgress(
  { taskById }: UmbrellaData,
  childTasks: readonly Task[],
  children: readonly UmbrellaChildItem[],
): UmbrellaChildrenStatusResponse["progress"] {
  const isFinished = (item: UmbrellaChildItem) => FINISHED_TASK_STATUSES.has(item.taskStatus);
  const openTasks = childTasks.filter((task) => !FINISHED_TASK_STATUSES.has(task.status));
  return {
    total: children.length,
    running: children.filter((item) => item.isRunning).length,
    merged: children.filter((item) => item.merged).length,
    done: children.filter((item) => isFinished(item) || item.childState === "done" || item.merged).length,
    needsHuman: openTasks.filter((task) => task.needsHuman !== undefined).length,
    blocked: openTasks.filter((task) => isTaskBlocked(task, taskById)).length,
    pendingApproval: openTasks.filter((task) => task.pendingApproval === true).length,
    inProgress: openTasks.filter((task) => task.status === "in_progress").length,
  };
}

export async function evaluateUmbrellaChildren(
  deps: T3ServiceDeps,
  parentTaskRef: string,
  options: { max?: number | undefined; hostId?: string | undefined } = {},
): Promise<EvaluatedUmbrellaChildren> {
  const parentTaskId = await resolveTaskRef(deps.storage, parentTaskRef);
  const parentTask = await deps.storage.getTask(parentTaskId);
  if (!parentTask) {
    throw new NotFoundError("task", parentTaskId);
  }
  const data = await loadUmbrellaData(deps, parentTask, options);
  const childTasks = listChildTasks(data);
  const { picked, skipped, maxParallelChildren } = pickUmbrellaBatch(data, childTasks, options.max);

  const pickedIds = new Set(picked.map((candidate) => candidate.id));
  const skipByTaskId = new Map(skipped.map((skip) => [skip.taskId, skip]));
  const children = childTasks.map((task) =>
    buildChildItem(data, task, { isPicked: pickedIds.has(task.id), skip: skipByTaskId.get(task.id) }),
  );
  const childById = new Map(children.map((item) => [item.taskId, item]));

  return {
    parentTask,
    projectById: data.projectById,
    picked,
    skipped,
    status: {
      parentTaskId: parentTask.id,
      children,
      progress: countProgress(data, childTasks, children),
      readyBatch: picked
        .map((candidate) => childById.get(candidate.id))
        .filter((item) => item !== undefined)
        .map(toReadyBatchItem),
      maxParallelChildren,
      launchReadiness: getUmbrellaLaunchReadiness(parentTask, data.parentRun, data.parentLabel),
    },
  };
}

/**
 * Returns the live status of all child tasks under an umbrella task, including resolved tier/model,
 * git metadata, merge state, skip reasons for waiting children, and the ready batch that
 * `startReadyChildrenInT3` would pick next (#BIT-191).
 */
export async function getUmbrellaChildrenStatus(
  deps: T3ServiceDeps,
  parentTaskRef: string,
  options?: { max?: number | undefined; hostId?: string | undefined },
): Promise<UmbrellaChildrenStatusResponse> {
  const evaluated = await evaluateUmbrellaChildren(deps, parentTaskRef, options);
  return evaluated.status;
}
