import {
  isActiveAgentRunState,
  taskCode,
  type ActiveAgentRunState,
  type AgentRun,
  type Project,
  type T3ProjectActiveSession,
  type Task,
} from "@bitig/core";

export interface ResolvedProjectActiveSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly state: ActiveAgentRunState;
  readonly taskId?: string | undefined;
  readonly taskCode?: string | undefined;
  readonly title: string;
  readonly link?: string | undefined;
  readonly model?: string | undefined;
  readonly branch?: string | undefined;
  readonly headSha?: string | undefined;
  readonly diffStat?: AgentRun["diffStat"];
  readonly pullRequestUrls?: readonly string[] | undefined;
  /** When the run started; only known for task runs Bitig launched. */
  readonly startedAt?: string | undefined;
  /** The last time the run or thread changed. */
  readonly updatedAt?: string | undefined;
  /** The child task an umbrella session is waiting on (#BIT-141). */
  readonly waitingForTaskId?: string | undefined;
  readonly waitingForTaskCode?: string | undefined;
  readonly waitingForTaskTitle?: string | undefined;
  readonly waitingForThreadLink?: string | undefined;
  /** Last known state from a host that could not be read on the last poll (#BIT-218). */
  readonly stale?: boolean | undefined;
  /** Set on an untracked orphan sibling of a tracked run; such a session has no task of its own (#BIT-439). */
  readonly orphanOfTaskId?: string | undefined;
  readonly orphanOfTaskCode?: string | undefined;
  /** The T3 host the thread runs on; Settle needs it to reach the thread (#BIT-439). */
  readonly hostId?: string | undefined;
}

const SAFE_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

/**
 * Trims a T3 thread link and keeps it only if it is http(s), so a malformed value from the T3
 * host can never be rendered as a `javascript:` href.
 */
export function cleanT3Link(rawLink: string | undefined): string | undefined {
  if (!rawLink) return undefined;
  const trimmed = rawLink.trim().replace(/^<|>$/g, "").trim();
  if (trimmed.length === 0) return undefined;
  try {
    return SAFE_LINK_PROTOCOLS.has(new URL(trimmed).protocol) ? trimmed : undefined;
  } catch {
    // Not an absolute URL, so it cannot be opened as a thread link.
    return undefined;
  }
}

/**
 * The later of a stored run's `updatedAt` and its live T3 thread's `updatedAt`. The run record only
 * changes on state or git metadata updates, so the thread time is the real last-activity signal
 * (#BIT-215); an unparseable value never wins.
 */
function latestTimestamp(runUpdatedAt: string, threadUpdatedAt: string | undefined): string {
  if (threadUpdatedAt === undefined) return runUpdatedAt;
  const threadTime = Date.parse(threadUpdatedAt);
  if (Number.isNaN(threadTime)) return runUpdatedAt;
  const runTime = Date.parse(runUpdatedAt);
  return Number.isNaN(runTime) || threadTime > runTime ? threadUpdatedAt : runUpdatedAt;
}

interface SessionLookupContext {
  readonly project: Project;
  readonly projectsById: ReadonlyMap<string, Project> | undefined;
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly runsByTaskId: ReadonlyMap<string, AgentRun>;
  readonly sessionsByTaskId: ReadonlyMap<string, T3ProjectActiveSession>;
  readonly sessionsByThreadId: ReadonlyMap<string, T3ProjectActiveSession>;
}

interface ResolveSessionsOptions {
  readonly project: Project;
  readonly tasks: readonly Task[];
  readonly runs: readonly AgentRun[];
  readonly activeSessions: readonly T3ProjectActiveSession[];
  readonly projectsById?: ReadonlyMap<string, Project> | undefined;
}

function createLookupContext(options: ResolveSessionsOptions): SessionLookupContext {
  const { project, tasks, runs, activeSessions, projectsById } = options;
  return {
    project,
    projectsById,
    tasksById: new Map(tasks.map((t) => [t.id, t])),
    runsByTaskId: new Map(runs.map((r) => [r.taskId, r])),
    sessionsByTaskId: new Map(activeSessions.flatMap((s) => (s.taskId ? [[s.taskId, s] as const] : []))),
    sessionsByThreadId: new Map(activeSessions.map((s) => [s.threadId, s])),
  };
}

function pickRunGitFields(run: AgentRun | undefined): Partial<ResolvedProjectActiveSession> {
  if (!run) return {};
  const pullRequestUrls = run.pullRequestUrls && run.pullRequestUrls.length > 0 ? run.pullRequestUrls : undefined;
  return {
    ...(run.branch ? { branch: run.branch } : {}),
    ...(run.headSha ? { headSha: run.headSha } : {}),
    ...(run.diffStat ? { diffStat: run.diffStat } : {}),
    ...(pullRequestUrls ? { pullRequestUrls } : {}),
  };
}

function findProjectForTask(ctx: SessionLookupContext, task: Task): Project | undefined {
  if (task.projectId === ctx.project.id) return ctx.project;
  return ctx.projectsById?.get(task.projectId);
}

function resolveWaitingLink(ctx: SessionLookupContext, waitingForTaskId: string): string | undefined {
  const waitingRunLink = ctx.runsByTaskId.get(waitingForTaskId)?.link;
  const rawLink = waitingRunLink ?? ctx.sessionsByTaskId.get(waitingForTaskId)?.link;
  return cleanT3Link(rawLink);
}

function resolveWaitingDetails(
  ctx: SessionLookupContext,
  state: ActiveAgentRunState,
  waitingForTaskId: string | undefined,
): Partial<ResolvedProjectActiveSession> {
  if (state !== "waiting_subagent" || !waitingForTaskId) return {};
  const waitingTask = ctx.tasksById.get(waitingForTaskId);
  const waitingCode = waitingTask ? taskCode(waitingTask, findProjectForTask(ctx, waitingTask)) : undefined;
  const waitingTitle = waitingTask?.title;
  const waitingLink = resolveWaitingLink(ctx, waitingForTaskId);
  return {
    waitingForTaskId,
    ...(waitingCode ? { waitingForTaskCode: waitingCode } : {}),
    ...(waitingTitle ? { waitingForTaskTitle: waitingTitle } : {}),
    ...(waitingLink ? { waitingForThreadLink: waitingLink } : {}),
  };
}

function buildActiveRunEntry(
  ctx: SessionLookupContext,
  run: AgentRun,
  task: Task,
): ResolvedProjectActiveSession | null {
  if (!isActiveAgentRunState(run.state)) return null;
  const code = taskCode(task, ctx.project);
  const link = cleanT3Link(run.link);
  const liveThread = ctx.sessionsByThreadId.get(run.threadId);
  return {
    threadId: run.threadId,
    projectId: ctx.project.id,
    state: run.state,
    taskId: task.id,
    ...(code ? { taskCode: code } : {}),
    title: task.title,
    ...(link ? { link } : {}),
    ...(run.model ? { model: run.model } : {}),
    ...pickRunGitFields(run),
    startedAt: run.startedAt,
    updatedAt: latestTimestamp(run.updatedAt, liveThread?.updatedAt),
    ...resolveWaitingDetails(ctx, run.state, run.waitingForTaskId),
    ...(liveThread?.stale ? { stale: true } : {}),
  };
}

function resolveLiveSessionTaskMeta(ctx: SessionLookupContext, session: T3ProjectActiveSession) {
  const task = session.taskId ? ctx.tasksById.get(session.taskId) : undefined;
  const taskId = task ? task.id : session.taskId;
  const code = task ? taskCode(task, ctx.project) : undefined;
  const title = task?.title ?? session.title ?? session.threadId;
  return { taskId, code, title };
}

function pickLiveSessionFields(session: T3ProjectActiveSession) {
  const link = cleanT3Link(session.link);
  return {
    ...(link ? { link } : {}),
    ...(session.model ? { model: session.model } : {}),
    ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
    ...(session.stale ? { stale: true } : {}),
  };
}

/** The tracked task an orphan sibling shadows, so the row can name it without linking it as its own session (#BIT-439). */
function resolveOrphanDetails(
  ctx: SessionLookupContext,
  session: T3ProjectActiveSession,
): Partial<ResolvedProjectActiveSession> {
  if (!session.orphanOfTaskId) return {};
  const orphanOfTask = ctx.tasksById.get(session.orphanOfTaskId);
  const orphanOfTaskCode = orphanOfTask ? taskCode(orphanOfTask, findProjectForTask(ctx, orphanOfTask)) : undefined;
  return {
    orphanOfTaskId: session.orphanOfTaskId,
    ...(orphanOfTaskCode ? { orphanOfTaskCode } : {}),
    ...(session.hostId ? { hostId: session.hostId } : {}),
  };
}

function buildLiveSessionEntry(
  ctx: SessionLookupContext,
  session: T3ProjectActiveSession,
): ResolvedProjectActiveSession | null {
  if (!isActiveAgentRunState(session.state)) return null;
  const meta = resolveLiveSessionTaskMeta(ctx, session);
  const existingRun = session.taskId ? ctx.runsByTaskId.get(session.taskId) : undefined;
  const waitingId = session.waitingForTaskId ?? existingRun?.waitingForTaskId;
  return {
    threadId: session.threadId,
    projectId: ctx.project.id,
    state: session.state,
    ...(meta.taskId ? { taskId: meta.taskId } : {}),
    ...(meta.code ? { taskCode: meta.code } : {}),
    title: meta.title,
    ...pickLiveSessionFields(session),
    ...pickRunGitFields(existingRun),
    ...resolveWaitingDetails(ctx, session.state, waitingId),
    ...resolveOrphanDetails(ctx, session),
  };
}

function resolveProjectSessions(options: ResolveSessionsOptions): ResolvedProjectActiveSession[] {
  const { project, runs, activeSessions } = options;
  const ctx = createLookupContext(options);
  const seenThreadIds = new Set<string>();
  const resolved: ResolvedProjectActiveSession[] = [];

  for (const run of runs) {
    const task = ctx.tasksById.get(run.taskId);
    if (task?.projectId !== project.id) continue;
    const entry = buildActiveRunEntry(ctx, run, task);
    if (!entry) continue;
    seenThreadIds.add(run.threadId);
    resolved.push(entry);
  }

  for (const session of activeSessions) {
    if (session.projectId !== project.id || seenThreadIds.has(session.threadId)) continue;
    const entry = buildLiveSessionEntry(ctx, session);
    if (!entry) continue;
    seenThreadIds.add(session.threadId);
    resolved.push(entry);
  }

  return resolved;
}

export function resolveProjectActiveSessions(
  project: Project,
  tasks: readonly Task[],
  runs: readonly AgentRun[] = [],
  activeSessions: readonly T3ProjectActiveSession[] = [],
): ResolvedProjectActiveSession[] {
  return resolveProjectSessions({ project, tasks, runs, activeSessions });
}

/**
 * Active sessions across every given project, in project order. A thread belongs to one project,
 * so the per-project de-duplication by thread id also holds workspace-wide.
 */
export function resolveWorkspaceActiveSessions(
  projects: readonly Project[],
  tasks: readonly Task[],
  runs: readonly AgentRun[] = [],
  activeSessions: readonly T3ProjectActiveSession[] = [],
): ResolvedProjectActiveSession[] {
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  return projects.flatMap((project) => resolveProjectSessions({ project, tasks, runs, activeSessions, projectsById }));
}
