/**
 * "Where you left off": the project and tasks touched most recently, so a person
 * coming back after a day or two can see what they (or their agents) were on.
 * Built only from what every task already carries (`updatedAt`, lifecycle
 * timestamps, `activity`), so it works the same over every storage backend.
 */
import { compareTasks, sortProjectsByActivity } from "./entities";
import { isActiveAgentRunState } from "./t3/run-states";
import type { AgentRun } from "./t3/agent-run";
import type { Project, Task } from "./types";

/** In-progress tasks shown at most; the rest are only counted. */
export const LEFT_OFF_IN_PROGRESS_LIMIT = 5;
/** Recently touched tasks shown at most. */
export const LEFT_OFF_RECENT_LIMIT = 8;

/** What the last touch on a task did, as far as its timestamps tell. */
type TaskTouchKind = "created" | "started" | "completed" | "updated";

interface LeftOffProject {
  readonly project: Project;
  /** The newest `updatedAt` among the project and its tasks. */
  readonly lastActiveAt: string;
  readonly inProgressCount: number;
  /** Tasks still to do or in progress. */
  readonly openCount: number;
}

interface LeftOffTask {
  readonly task: Task;
  readonly project: Project | undefined;
  /** The first unchecked subtask: usually the next thing to pick up. */
  readonly nextSubtask: string | undefined;
}

export interface LeftOffTouch {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly at: string;
  readonly kind: TaskTouchKind;
  /** The agent or actor behind the touch, when one was recorded. */
  readonly actor: string | undefined;
}

export interface WhereYouLeftOff {
  readonly lastProject: LeftOffProject | undefined;
  /** Newest touch first, at most `LEFT_OFF_IN_PROGRESS_LIMIT`. */
  readonly inProgress: readonly LeftOffTask[];
  /** Every in-progress task, including the ones not listed. */
  readonly inProgressCount: number;
  /** Newest touch first, at most `LEFT_OFF_RECENT_LIMIT`. */
  readonly recent: readonly LeftOffTouch[];
}

export type WhileAwayOutcome = "finished" | "stuck" | "waiting" | "working";

interface WhileAwayTask {
  readonly task: Task;
  readonly project: Project;
  readonly outcome: WhileAwayOutcome;
}

export interface WhileAwayGroup {
  readonly umbrella: Task;
  readonly project: Project;
  readonly tasks: readonly WhileAwayTask[];
}

export interface WhileYouWereAway {
  readonly finished: readonly WhileAwayGroup[];
  readonly stuck: readonly WhileAwayGroup[];
  readonly waiting: readonly WhileAwayGroup[];
  readonly working: readonly WhileAwayGroup[];
}

export interface WhileYouWereAwayInput {
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly runs: readonly AgentRun[];
  readonly lastDismissedAt: string;
  readonly waitingTaskIds?: readonly string[];
  readonly stuckTaskIds?: readonly string[];
}

const STUCK_RUN_STATES = new Set<AgentRun["state"]>(["failed", "stopped", "offline"]);

function runIsStuck(run: AgentRun | undefined): boolean {
  return run !== undefined && STUCK_RUN_STATES.has(run.state);
}

function runIsActive(run: AgentRun | undefined): boolean {
  return run !== undefined && isActiveAgentRunState(run.state);
}

function compareByLastTouch(a: Task, b: Task): number {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || compareTasks(a, b);
}

function taskActivityAt(task: Task, run: AgentRun | undefined): string {
  return (
    [task.updatedAt, ...(task.activity ?? []).map((entry) => entry.timestamp), ...(run ? [run.updatedAt] : [])]
      .sort()
      .at(-1) ?? task.updatedAt
  );
}

function activityIsNewerThan(task: Task, run: AgentRun | undefined, lastDismissedAt: string): boolean {
  return Date.parse(taskActivityAt(task, run)) > Date.parse(lastDismissedAt);
}

function taskOutcome(
  task: Task,
  run: AgentRun | undefined,
  waitingTaskIds: ReadonlySet<string>,
  stuckTaskIds: ReadonlySet<string>,
): WhileAwayOutcome | undefined {
  const isStuck = stuckTaskIds.has(task.id) || runIsStuck(run);
  const isWaiting = waitingTaskIds.has(task.id) || Boolean(task.needsHuman) || run?.state === "waiting_for_approval";
  const isWorking = task.status === "in_progress" || runIsActive(run);
  if (task.status === "done") return "finished";
  if (isStuck) return "stuck";
  if (isWaiting) return "waiting";
  return isWorking ? "working" : undefined;
}

function groupWhileAwayTasks(
  items: readonly WhileAwayTask[],
  tasksById: ReadonlyMap<string, Task>,
  projectsById: ReadonlyMap<string, Project>,
): WhileAwayGroup[] {
  const groups = new Map<string, { umbrella: Task; project: Project; tasks: WhileAwayTask[] }>();
  for (const item of items) {
    const parent = item.task.parentId ? tasksById.get(item.task.parentId) : undefined;
    const umbrella = parent?.projectId === item.task.projectId ? parent : item.task;
    const group = groups.get(umbrella.id) ?? {
      umbrella,
      project: projectsById.get(umbrella.projectId) ?? item.project,
      tasks: [],
    };
    group.tasks.push(item);
    groups.set(umbrella.id, group);
  }
  return [...groups.values()].sort((a, b) => compareTasks(a.umbrella, b.umbrella));
}

/** Groups changed tasks by their current outcome; repeated task activity cannot duplicate a task. */
export function whileYouWereAway(input: WhileYouWereAwayInput): WhileYouWereAway {
  const activeProjects = input.projects.filter((project) => project.archived !== true);
  const projectsById = new Map(activeProjects.map((project) => [project.id, project]));
  const tasksById = new Map(input.tasks.map((task) => [task.id, task]));
  const runsByTaskId = new Map(input.runs.map((run) => [run.taskId, run]));
  const waitingTaskIds = new Set(input.waitingTaskIds ?? []);
  const stuckTaskIds = new Set(input.stuckTaskIds ?? []);
  const items = input.tasks.flatMap((task): WhileAwayTask[] => {
    const project = projectsById.get(task.projectId);
    if (!project || task.status === "archived" || task.pendingApproval === true) return [];
    const run = runsByTaskId.get(task.id);
    if (!activityIsNewerThan(task, run, input.lastDismissedAt)) return [];
    const outcome = taskOutcome(task, run, waitingTaskIds, stuckTaskIds);
    return outcome ? [{ task, project, outcome }] : [];
  });
  const byOutcome = (outcome: WhileAwayOutcome) =>
    groupWhileAwayTasks(
      items.filter((item) => item.outcome === outcome),
      tasksById,
      projectsById,
    );
  return {
    finished: byOutcome("finished"),
    stuck: byOutcome("stuck"),
    waiting: byOutcome("waiting"),
    working: byOutcome("working"),
  };
}

/** The last touch on a task: what it did and who did it. */
export function lastTouch(task: Task): Pick<LeftOffTouch, "at" | "kind" | "actor"> {
  const at = task.updatedAt;
  const kind: TaskTouchKind =
    at === task.createdAt
      ? "created"
      : at === task.completedAt
        ? "completed"
        : at === task.startedAt
          ? "started"
          : "updated";
  const entry = task.activity?.at(-1);
  return { at, kind, actor: entry?.timestamp === at ? entry.actor : undefined };
}

/**
 * Summarizes where work stopped. Archived projects, their tasks, archived
 * tasks and pending-approval backlog tasks are left out.
 */
export function whereYouLeftOff(projects: readonly Project[], tasks: readonly Task[]): WhereYouLeftOff {
  const activeProjects = projects.filter((project) => project.archived !== true);
  const projectsById = new Map(activeProjects.map((project) => [project.id, project]));
  const liveTasks = tasks.filter(
    (task) => task.status !== "archived" && task.pendingApproval !== true && projectsById.has(task.projectId),
  );

  const inProgressTasks = liveTasks.filter((task) => task.status === "in_progress").sort(compareByLastTouch);
  const inProgress = inProgressTasks.slice(0, LEFT_OFF_IN_PROGRESS_LIMIT).map((task): LeftOffTask => ({
    task,
    project: projectsById.get(task.projectId),
    nextSubtask: task.checklist?.find((item) => !item.done)?.text,
  }));

  const recent = [...liveTasks]
    .sort(compareByLastTouch)
    .slice(0, LEFT_OFF_RECENT_LIMIT)
    .map((task): LeftOffTouch => ({ task, project: projectsById.get(task.projectId), ...lastTouch(task) }));

  return {
    lastProject: summarizeLastProject(activeProjects, liveTasks),
    inProgress,
    inProgressCount: inProgressTasks.length,
    recent,
  };
}

function summarizeLastProject(projects: readonly Project[], tasks: readonly Task[]): LeftOffProject | undefined {
  const project = sortProjectsByActivity(projects, tasks)[0];
  if (project === undefined) return undefined;
  const own = tasks.filter((task) => task.projectId === project.id);
  const lastActiveAt = own.reduce(
    (latest, task) => (Date.parse(task.updatedAt) > Date.parse(latest) ? task.updatedAt : latest),
    project.updatedAt,
  );
  return {
    project,
    lastActiveAt,
    inProgressCount: own.filter((task) => task.status === "in_progress").length,
    openCount: own.filter((task) => task.status === "todo" || task.status === "in_progress").length,
  };
}
