import {
  isActiveAgentRunState,
  isRunSilent,
  taskCode,
  T3_REQUEST_UNKNOWN_MESSAGE,
  type AgentRun,
  type Project,
  type Task,
} from "@bitig/core";
import { cleanT3Link, type ResolvedProjectActiveSession } from "../projects/activeSessions";
import { POSSIBLY_STUCK_AFTER_MS, endedRunOnOpenTask, isPossiblyStuck } from "../tasks/task-run-liveness";

export { POSSIBLY_STUCK_AFTER_MS };

/** Why a row sits in the "Needs you" inbox, most urgent first. */
const ATTENTION_REASONS = [
  "thread_waiting",
  "needs_human",
  "silent_run",
  "agent_stopped",
  "review_done",
  "awaiting_approval",
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

const REASON_RANK: Record<AttentionReason, number> = Object.fromEntries(
  ATTENTION_REASONS.map((reason, index) => [reason, index]),
) as Record<AttentionReason, number>;

/** An in-progress task counts as stalled once nothing has touched it for this long. */
const STALLED_AFTER_MS = 3_600_000;

export interface AttentionItem {
  /** Stable React key: the task id, or the thread id for a project-level thread. */
  readonly key: string;
  readonly reason: AttentionReason;
  readonly title: string;
  readonly task?: Task | undefined;
  readonly project?: Project | undefined;
  readonly code?: string | undefined;
  /** When the item started waiting; the inbox sorts oldest first within a reason. */
  readonly since: string;
  /** The question for `needs_human` or `thread_waiting`, or the run state for `agent_stopped`. */
  readonly detail?: string | undefined;
  /** The T3 thread, when one is known. */
  readonly threadLink?: string | undefined;
  /** The run a `silent_run` item is about; Restart needs its ID (BIT-393). */
  readonly runId?: string | undefined;
  readonly branch?: string | undefined;
  readonly headSha?: string | undefined;
  readonly diffStat?: AgentRun["diffStat"];
  readonly pullRequestUrls?: readonly string[] | undefined;
}

export interface StalledTask {
  readonly task: Task;
  readonly project: Project;
  readonly code?: string | undefined;
  /** The task's last update. */
  readonly idleSince: string;
  /** The task's last T3 run, if it ever had one (it is then `offline`). */
  readonly lastRun?: AgentRun | undefined;
}

export interface DashboardInput {
  /** Projects shown on the dashboard; tasks of other (e.g. archived) projects are ignored. */
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
  readonly runs: readonly AgentRun[];
  /** Active sessions already resolved for the same projects. */
  readonly sessions: readonly ResolvedProjectActiveSession[];
}

/** Tasks in a shown project that are not archived, whether or not they wait for approval. */
function shownTasks(projects: readonly Project[], tasks: readonly Task[]): Task[] {
  const projectIds = new Set(projects.map((project) => project.id));
  return tasks.filter((task) => projectIds.has(task.projectId) && task.status !== "archived");
}

/**
 * Tasks the dashboard works on: shown and not in Backlog (`pendingApproval`). Backlog tasks only
 * surface as `awaiting_approval` items until a person approves them.
 */
function tasksInProjects(projects: readonly Project[], tasks: readonly Task[]): Task[] {
  return shownTasks(projects, tasks).filter((task) => task.pendingApproval !== true);
}

function compareAttention(a: AttentionItem, b: AttentionItem): number {
  return REASON_RANK[a.reason] - REASON_RANK[b.reason] || a.since.localeCompare(b.since) || a.key.localeCompare(b.key);
}

interface GitFieldsSource {
  readonly branch?: string | null | undefined;
  readonly headSha?: string | null | undefined;
  readonly diffStat?: AttentionItem["diffStat"] | null | undefined;
  readonly pullRequestUrls?: readonly string[] | undefined;
}

function pickGitFields(source: GitFieldsSource | undefined): Partial<AttentionItem> {
  if (!source) return {};
  return {
    ...(source.branch ? { branch: source.branch } : {}),
    ...(source.headSha ? { headSha: source.headSha } : {}),
    ...(source.diffStat ? { diffStat: source.diffStat } : {}),
    ...(source.pullRequestUrls?.length ? { pullRequestUrls: source.pullRequestUrls } : {}),
  };
}

interface AttentionContext {
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly runsByTaskId: ReadonlyMap<string, AgentRun>;
  readonly byTask: Map<string, AttentionItem>;
}

function offerAttention(byTask: Map<string, AttentionItem>, item: AttentionItem): void {
  const existing = byTask.get(item.key);
  if (existing === undefined || REASON_RANK[item.reason] < REASON_RANK[existing.reason]) {
    byTask.set(item.key, item);
  }
}

/**
 * Working runs the sweep has confirmed silent (BIT-393). They are listed here, not under Working now,
 * so a person decides whether to restart them.
 */
function collectSilentRuns(ctx: AttentionContext, runs: readonly AgentRun[]): void {
  for (const run of runs) {
    // The sweep stores the last T3 event before it confirms silence, so a silent run always has it.
    if (!isRunSilent(run) || run.lastActivityAt === undefined) continue;
    const task = ctx.tasksById.get(run.taskId);
    if (task === undefined) continue;
    offerAttention(
      ctx.byTask,
      buildTaskAttentionItem(ctx, task, "silent_run", {
        since: run.lastActivityAt,
        extra: { runId: run.id },
      }),
    );
  }
}

function buildTaskAttentionItem(
  ctx: AttentionContext,
  task: Task,
  reason: AttentionReason,
  options: { readonly since: string; readonly extra?: Partial<AttentionItem> | undefined },
): AttentionItem {
  const project = ctx.projectsById.get(task.projectId);
  const run = ctx.runsByTaskId.get(task.id);
  return {
    key: task.id,
    reason,
    title: task.title,
    task,
    project,
    code: taskCode(task, project),
    since: options.since,
    ...pickGitFields(run),
    ...options.extra,
  };
}

function collectWaitingSessions(
  ctx: AttentionContext,
  sessions: readonly ResolvedProjectActiveSession[],
): AttentionItem[] {
  const threadItems: AttentionItem[] = [];
  for (const session of sessions) {
    if (session.state !== "waiting_for_approval") continue;
    const since = session.updatedAt ?? session.startedAt ?? "";
    if (session.taskId !== undefined) {
      // A task thread only counts while its task is shown: not archived, not in Backlog.
      const task = ctx.tasksById.get(session.taskId);
      if (task !== undefined) {
        const extra: Partial<AttentionItem> = {
          threadLink: session.link,
          detail: task.needsHuman ?? T3_REQUEST_UNKNOWN_MESSAGE,
        };
        offerAttention(ctx.byTask, buildTaskAttentionItem(ctx, task, "thread_waiting", { since, extra }));
      }
      continue;
    }
    threadItems.push({
      key: session.threadId,
      reason: "thread_waiting",
      detail: T3_REQUEST_UNKNOWN_MESSAGE,
      title: session.title,
      project: ctx.projectsById.get(session.projectId),
      code: session.taskCode,
      since,
      threadLink: session.link,
      ...pickGitFields(session),
    });
  }
  return threadItems;
}

function collectStoppedRuns(ctx: AttentionContext, runs: readonly AgentRun[]): void {
  for (const run of runs) {
    const task = ctx.tasksById.get(run.taskId);
    const endedState = task === undefined ? undefined : endedRunOnOpenTask(task, run);
    if (task === undefined || endedState === undefined) continue;
    offerAttention(
      ctx.byTask,
      buildTaskAttentionItem(ctx, task, "agent_stopped", {
        since: run.updatedAt,
        extra: { detail: endedState, threadLink: cleanT3Link(run.link) },
      }),
    );
  }
}

function collectTaskAttention(
  ctx: AttentionContext,
  visibleTasks: readonly Task[],
  allShownTasks: readonly Task[],
  sessions: readonly ResolvedProjectActiveSession[],
): void {
  // An agent can mark its task done and keep working; it is not ready for review until the run ends.
  const activeTaskIds = new Set(
    sessions.flatMap((session) =>
      session.taskId !== undefined && isActiveAgentRunState(session.state) ? [session.taskId] : [],
    ),
  );
  for (const task of visibleTasks) {
    if (task.needsHuman !== undefined) {
      offerAttention(
        ctx.byTask,
        buildTaskAttentionItem(ctx, task, "needs_human", {
          since: task.updatedAt,
          extra: { detail: task.needsHuman },
        }),
      );
    }
    if (task.status === "done" && !activeTaskIds.has(task.id)) {
      offerAttention(
        ctx.byTask,
        buildTaskAttentionItem(ctx, task, "review_done", { since: task.completedAt ?? task.updatedAt }),
      );
    }
  }
  for (const task of allShownTasks) {
    if (task.pendingApproval === true) {
      offerAttention(ctx.byTask, buildTaskAttentionItem(ctx, task, "awaiting_approval", { since: task.updatedAt }));
    }
  }
}

/**
 * Everything waiting on a person, one row per task (its most urgent reason) plus one row per
 * project-level thread waiting for input. Backlog tasks get a single `awaiting_approval` row.
 * Sorted by reason, then longest waiting first.
 */
export function buildAttentionItems({ projects, tasks, runs, sessions }: DashboardInput): AttentionItem[] {
  const allShownTasks = shownTasks(projects, tasks);
  const visibleTasks = allShownTasks.filter((task) => task.pendingApproval !== true);
  const ctx: AttentionContext = {
    projectsById: new Map(projects.map((project) => [project.id, project])),
    tasksById: new Map(visibleTasks.map((task) => [task.id, task])),
    runsByTaskId: new Map(runs.map((run) => [run.taskId, run])),
    byTask: new Map<string, AttentionItem>(),
  };

  const threadItems = collectWaitingSessions(ctx, sessions);
  collectStoppedRuns(ctx, runs);
  collectSilentRuns(ctx, runs);
  collectTaskAttention(ctx, visibleTasks, allShownTasks, sessions);

  return [...ctx.byTask.values(), ...threadItems].sort(compareAttention);
}

/** Count chips for the Needs you groups. Stalled tasks are not attention items, so they are counted apart. */
export interface NeedsYouCounts {
  readonly waitingOnYou: number;
  readonly awaitingApproval: number;
  readonly stalled: number;
}

export function countNeedsYou(items: readonly AttentionItem[], stalled: readonly StalledTask[]): NeedsYouCounts {
  let awaitingApproval = 0;
  for (const item of items) {
    if (item.reason === "awaiting_approval") awaitingApproval += 1;
  }
  return { waitingOnYou: items.length - awaitingApproval, awaitingApproval, stalled: stalled.length };
}

/**
 * Working sessions, leaving out the runs Needs you lists as silent: a silent run is listed once, under
 * Needs you, not under Working now (BIT-393).
 */
export function workingNowSessions(
  sessions: readonly ResolvedProjectActiveSession[],
  attention: readonly AttentionItem[],
): ResolvedProjectActiveSession[] {
  const silentTaskIds = new Set(attention.flatMap((item) => (item.reason === "silent_run" ? [item.key] : [])));
  return workingSessions(
    sessions.filter((session) => session.taskId === undefined || !silentTaskIds.has(session.taskId)),
  );
}

/** Threads an agent is working on right now (including queued runs and umbrella sessions waiting on a child task), longest running first. */
export function workingSessions(sessions: readonly ResolvedProjectActiveSession[]): ResolvedProjectActiveSession[] {
  return sessions
    .filter(
      (session) => session.state === "queued" || session.state === "working" || session.state === "waiting_subagent",
    )
    .sort((a, b) => {
      const aSince = a.startedAt ?? a.updatedAt ?? "";
      const bSince = b.startedAt ?? b.updatedAt ?? "";
      return aSince.localeCompare(bSince) || a.threadId.localeCompare(b.threadId);
    });
}

/**
 * Whether a working thread has not changed for longer than `POSSIBLY_STUCK_AFTER_MS`. Only `working`
 * counts: `waiting_subagent` waits on a child by design, and `queued` has its own dispatch controls.
 * A session without a usable `updatedAt` is not flagged, because its age is unknown.
 */
export function isPossiblyStuckSession(session: ResolvedProjectActiveSession, now: Date): boolean {
  return isPossiblyStuck(session.state, session.updatedAt, now);
}

function hasActiveOrEndedRun(task: Task, run: AgentRun | undefined): boolean {
  if (run === undefined) return false;
  return isActiveAgentRunState(run.state) || endedRunOnOpenTask(task, run) !== undefined;
}

function isStalledCandidate(task: Task, run: AgentRun | undefined, cutoff: number): boolean {
  if (task.status !== "in_progress" || task.needsHuman !== undefined) return false;
  // Active runs are working; ended runs are already in the inbox as `agent_stopped`.
  if (hasActiveOrEndedRun(task, run)) return false;
  const updatedAt = Date.parse(task.updatedAt);
  return !Number.isNaN(updatedAt) && updatedAt <= cutoff;
}

/**
 * In-progress tasks no agent is working on: no active thread, no ended run waiting for review,
 * no open question, and idle for at least `STALLED_AFTER_MS`. Longest idle first.
 */
export function findStalledTasks({ projects, tasks, runs, sessions }: DashboardInput, now: Date): StalledTask[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const runsByTask = new Map(runs.map((run) => [run.taskId, run]));
  const activeTaskIds = new Set(sessions.flatMap((session) => (session.taskId === undefined ? [] : [session.taskId])));
  const cutoff = now.getTime() - STALLED_AFTER_MS;
  const stalled: StalledTask[] = [];

  for (const task of tasksInProjects(projects, tasks)) {
    const run = runsByTask.get(task.id);
    const project = projectsById.get(task.projectId);
    if (activeTaskIds.has(task.id) || project === undefined || !isStalledCandidate(task, run, cutoff)) {
      continue;
    }
    stalled.push({ task, project, code: taskCode(task, project), idleSince: task.updatedAt, lastRun: run });
  }

  return stalled.sort((a, b) => a.idleSince.localeCompare(b.idleSince) || a.task.id.localeCompare(b.task.id));
}
