import {
  isActiveAgentRunState,
  isActiveWorkQueueEntryState,
  planWorkQueue,
  taskCode,
  type Project,
  type ProjectRunSettings,
  type Task,
  type WorkQueueItem,
  type WorkQueuePlan,
  type WorkQueuePlanProject,
  type WorkQueuePlanTask,
  type WorkQueueProjectRef,
} from "@bitig/core";
import type { D1WorkQueueStore, StoredTaskRunProfile } from "@bitig/storage-d1";
import { itemCode } from "./common";
import type { WorkQueueServiceDeps } from "./types";

export interface PlanContext {
  readonly projects: readonly Project[];
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly projectRefs: readonly WorkQueueProjectRef[];
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly tasksByCode: ReadonlyMap<string, Task>;
  readonly codesByTaskId: ReadonlyMap<string, string>;
  readonly hostIdByProjectId: ReadonlyMap<string, string | undefined>;
  readonly connectedProjectIds: ReadonlySet<string>;
  readonly activeTaskIds: readonly string[];
  readonly queuedTaskIds: readonly string[];
  readonly profilesByTaskId: ReadonlyMap<string, StoredTaskRunProfile>;
}

/** Task IDs that already hold an active entry in one of the organisation's open queues. */
async function listQueuedTaskIds(queueStore: D1WorkQueueStore): Promise<string[]> {
  const queues = await queueStore.listQueues({ openOnly: true });
  const entries = await Promise.all(queues.map((queue) => queueStore.listEntries(queue.id)));
  return entries
    .flat()
    .filter((entry) => isActiveWorkQueueEntryState(entry.state))
    .map((entry) => entry.taskId);
}

/** Ticket codes of every task whose project has a key, in both directions. */
function indexCodes(tasks: readonly Task[], projectsById: ReadonlyMap<string, Project>) {
  const tasksByCode = new Map<string, Task>();
  const codesByTaskId = new Map<string, string>();
  for (const task of tasks) {
    const code = taskCode(task, projectsById.get(task.projectId));
    if (code === undefined) continue;
    tasksByCode.set(code.toUpperCase(), task);
    codesByTaskId.set(task.id, code);
  }
  return { tasksByCode, codesByTaskId };
}

export async function loadPlanContext(deps: WorkQueueServiceDeps): Promise<PlanContext> {
  const { storage, store } = deps.t3;
  const [allProjects, tasks, mappings, runs, profiles, queuedTaskIds] = await Promise.all([
    storage.getProjects(),
    storage.getTasks(),
    store.listProjectMappings(),
    store.listAgentRuns(),
    store.listTaskRunProfiles(),
    listQueuedTaskIds(deps.queueStore),
  ]);
  const projects = allProjects.filter((project) => project.archived !== true && project.key !== undefined);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const { tasksByCode, codesByTaskId } = indexCodes(tasks, projectsById);
  return {
    projects,
    projectsById,
    projectRefs: projects.flatMap((project) => (project.key ? [{ key: project.key, name: project.name }] : [])),
    tasksById: new Map(tasks.map((task) => [task.id, task])),
    tasksByCode,
    codesByTaskId,
    hostIdByProjectId: new Map(mappings.map((mapping) => [mapping.projectId, mapping.hostId ?? undefined])),
    connectedProjectIds: new Set(mappings.map((mapping) => mapping.projectId)),
    activeTaskIds: runs.filter((run) => isActiveAgentRunState(run.state)).map((run) => run.taskId),
    queuedTaskIds,
    profilesByTaskId: new Map(profiles.map((profile) => [profile.taskId, profile])),
  };
}

/** Run settings of every project that has a listed task; other projects never form a lane. */
export async function loadLaneSettings(
  deps: WorkQueueServiceDeps,
  context: PlanContext,
  items: readonly WorkQueueItem[],
): Promise<Map<string, ProjectRunSettings | undefined>> {
  const projectIds = new Set<string>();
  for (const item of items) {
    const task = context.tasksByCode.get(itemCode(item));
    if (task) projectIds.add(task.projectId);
  }
  const loaded = await Promise.all(
    [...projectIds].map(
      async (projectId) => [projectId, await deps.t3.store.getProjectRunSettings(projectId)] as const,
    ),
  );
  return new Map(loaded);
}

function planProject(
  context: PlanContext,
  project: Project,
  settings: ProjectRunSettings | undefined,
): WorkQueuePlanProject {
  return {
    id: project.id,
    key: project.key ?? project.id,
    connected: context.connectedProjectIds.has(project.id),
    ...(settings ? { serialPaths: settings.serialPaths } : {}),
    ...(settings ? { maxParallelChildren: settings.maxParallelChildren } : {}),
  };
}

/** Empty for a task without a ticket code: it cannot be listed or depended on by code. */
function planTask(context: PlanContext, task: Task): WorkQueuePlanTask[] {
  const code = context.codesByTaskId.get(task.id);
  if (code === undefined) return [];
  // A dependency on a task that no longer exists cannot hold anything back.
  const dependsOn = (task.dependsOn ?? []).filter((id) => context.tasksById.has(id));
  return [
    {
      id: task.id,
      code,
      projectId: task.projectId,
      status: task.status,
      parentId: task.parentId,
      dependsOn,
      pendingApproval: task.pendingApproval,
      needsHuman: task.needsHuman,
      order: task.order,
      profile: context.profilesByTaskId.get(task.id) ?? null,
    },
  ];
}

export function buildPlan(
  context: PlanContext,
  items: readonly WorkQueueItem[],
  settings: ReadonlyMap<string, ProjectRunSettings | undefined>,
): WorkQueuePlan {
  return planWorkQueue({
    items,
    tasks: [...context.tasksById.values()].flatMap((task) => planTask(context, task)),
    projects: context.projects.map((project) => planProject(context, project, settings.get(project.id))),
    activeTaskIds: context.activeTaskIds,
    queuedTaskIds: context.queuedTaskIds,
  });
}
