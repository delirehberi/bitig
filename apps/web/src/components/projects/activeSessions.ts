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

export function resolveProjectActiveSessions(
  project: Project,
  tasks: readonly Task[],
  runs: readonly AgentRun[] = [],
  activeSessions: readonly T3ProjectActiveSession[] = [],
  projectsById?: ReadonlyMap<string, Project>,
): ResolvedProjectActiveSession[] {
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const runsByTaskId = new Map(runs.map((r) => [r.taskId, r]));
  const sessionsByTaskId = new Map(
    activeSessions.flatMap((s) => (s.taskId ? [[s.taskId, s] as const] : [])),
  );
  const sessionsByThreadId = new Map(activeSessions.map((s) => [s.threadId, s]));
  const seenThreadIds = new Set<string>();
  const resolved: ResolvedProjectActiveSession[] = [];

  function resolveWaitingDetails(
    state: ActiveAgentRunState,
    waitingForTaskId: string | undefined,
  ): Partial<ResolvedProjectActiveSession> {
    if (state !== "waiting_subagent" || !waitingForTaskId) return {};
    const waitingTask = tasksById.get(waitingForTaskId);
    const waitingProject = waitingTask
      ? waitingTask.projectId === project.id
        ? project
        : projectsById?.get(waitingTask.projectId)
      : undefined;
    const waitingCode = waitingTask ? taskCode(waitingTask, waitingProject) : undefined;
    const waitingRun = runsByTaskId.get(waitingForTaskId);
    const waitingSession = sessionsByTaskId.get(waitingForTaskId);
    const waitingLink = cleanT3Link(waitingRun?.link ?? waitingSession?.link);
    return {
      waitingForTaskId,
      ...(waitingCode ? { waitingForTaskCode: waitingCode } : {}),
      ...(waitingTask?.title ? { waitingForTaskTitle: waitingTask.title } : {}),
      ...(waitingLink ? { waitingForThreadLink: waitingLink } : {}),
    };
  }

  for (const run of runs) {
    if (!isActiveAgentRunState(run.state)) continue;
    const task = tasksById.get(run.taskId);
    if (task?.projectId !== project.id) continue;
    seenThreadIds.add(run.threadId);
    const code = taskCode(task, project);
    const link = cleanT3Link(run.link);
    resolved.push({
      threadId: run.threadId,
      projectId: project.id,
      state: run.state,
      taskId: task.id,
      ...(code ? { taskCode: code } : {}),
      title: task.title,
      ...(link ? { link } : {}),
      ...(run.model ? { model: run.model } : {}),
      ...(run.branch ? { branch: run.branch } : {}),
      ...(run.headSha ? { headSha: run.headSha } : {}),
      ...(run.diffStat ? { diffStat: run.diffStat } : {}),
      ...(run.pullRequestUrls && run.pullRequestUrls.length > 0 ? { pullRequestUrls: run.pullRequestUrls } : {}),
      startedAt: run.startedAt,
      updatedAt: latestTimestamp(run.updatedAt, sessionsByThreadId.get(run.threadId)?.updatedAt),
      ...resolveWaitingDetails(run.state, run.waitingForTaskId),
      ...(sessionsByThreadId.get(run.threadId)?.stale ? { stale: true } : {}),
    });
  }

  for (const session of activeSessions) {
    if (session.projectId !== project.id) continue;
    if (!isActiveAgentRunState(session.state)) continue;
    if (seenThreadIds.has(session.threadId)) continue;
    seenThreadIds.add(session.threadId);
    const task = session.taskId ? tasksById.get(session.taskId) : undefined;
    const code = task ? taskCode(task, project) : undefined;
    const link = cleanT3Link(session.link);
    const existingRun = session.taskId ? runsByTaskId.get(session.taskId) : undefined;
    resolved.push({
      threadId: session.threadId,
      projectId: project.id,
      state: session.state,
      ...(task ? { taskId: task.id } : session.taskId ? { taskId: session.taskId } : {}),
      ...(code ? { taskCode: code } : {}),
      title: task?.title ?? session.title ?? session.threadId,
      ...(link ? { link } : {}),
      ...(session.model ? { model: session.model } : {}),
      ...(existingRun?.branch ? { branch: existingRun.branch } : {}),
      ...(existingRun?.headSha ? { headSha: existingRun.headSha } : {}),
      ...(existingRun?.diffStat ? { diffStat: existingRun.diffStat } : {}),
      ...(existingRun?.pullRequestUrls && existingRun.pullRequestUrls.length > 0
        ? { pullRequestUrls: existingRun.pullRequestUrls }
        : {}),
      ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
      ...resolveWaitingDetails(
        session.state,
        session.waitingForTaskId ?? existingRun?.waitingForTaskId,
      ),
      ...(session.stale ? { stale: true } : {}),
    });
  }

  return resolved;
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
  return projects.flatMap((project) =>
    resolveProjectActiveSessions(project, tasks, runs, activeSessions, projectsById),
  );
}
