import {
  type AgentRun,
  isActiveAgentRunState,
  type Project,
  type ProjectT3Thread,
  type T3ProjectActiveSession,
  type T3ProjectMapping,
  type T3ThreadListItem,
  type Task,
} from "@bitig/core";
import { omitFalsy } from "../records";
import { compositeThreadKey } from "./deps";
import { httpLinkOrUndefined, untrackedThreadWebLink } from "./links";
import type { LiveHosts } from "./live-hosts";
import { findOrphanSiblingTaskId } from "./orphan-siblings";
import { listedThreadState } from "./thread-state";

interface ActiveSessionSources {
  readonly runs: readonly AgentRun[];
  readonly tasksById: ReadonlyMap<string, Task>;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly hosts: LiveHosts;
  readonly mappings: readonly T3ProjectMapping[];
  readonly projectThreads: readonly ProjectT3Thread[];
}

/** Bitig project by host and T3 project, so identical T3 project IDs on two hosts never collide. */
type ProjectLookup = (hostId: string | undefined, t3ProjectId: string) => string | undefined;

function buildProjectLookup(mappings: readonly T3ProjectMapping[]): ProjectLookup {
  const projectIds = new Map(
    mappings.map((mapping) => [`${mapping.hostId ?? ""}\n${mapping.t3ProjectId}`, mapping.projectId]),
  );
  return (hostId, t3ProjectId) => projectIds.get(`${hostId ?? ""}\n${t3ProjectId}`);
}

/** The project mapped on the run's host, else one mapped without a host. */
function findRunProjectId({ hostId, t3ProjectId }: AgentRun, findProjectId: ProjectLookup): string | undefined {
  return findProjectId(hostId, t3ProjectId) ?? findProjectId(undefined, t3ProjectId);
}

function trackedSession(
  run: AgentRun,
  { tasksById, hosts }: ActiveSessionSources,
  findProjectId: ProjectLookup,
): T3ProjectActiveSession | undefined {
  const { hostId, threadId, t3ProjectId, state, waitingForTaskId } = run;
  if (!isActiveAgentRunState(state)) return undefined;
  const task: Partial<Task> = tasksById.get(run.taskId) ?? {};
  const projectId = task.projectId ?? findRunProjectId(run, findProjectId);
  if (!projectId) return undefined;
  const thread: Partial<T3ThreadListItem> = hosts.byId.get(hostId ?? "")?.threadsById.get(threadId) ?? {};
  return {
    threadId,
    projectId,
    t3ProjectId,
    state,
    taskId: run.taskId,
    updatedAt: thread.updatedAt ?? run.updatedAt,
    ...omitFalsy({
      hostId,
      title: [task.title, thread.title].find(Boolean),
      link: run.link,
      model: [run.model, thread.model].find(Boolean),
      waitingForTaskId: state === "waiting_subagent" && waitingForTaskId,
      stale: hosts.errors.some((hostError) => hostError.hostId === hostId),
    }),
  };
}

/**
 * Project-level threads Bitig started (#BIT-127) keep their stored projectId, title, and model
 * even if T3 omits `projectId` or if the project mapping was later reattached (#BIT-147).
 */
function untrackedSession(
  hostId: string,
  thread: T3ThreadListItem,
  projectThread: Partial<ProjectT3Thread>,
  {
    findProjectId,
    webLinkTemplates,
    orphanOfTaskId,
  }: Pick<LiveHosts, "webLinkTemplates"> & {
    readonly findProjectId: ProjectLookup;
    readonly orphanOfTaskId: string | undefined;
  },
): T3ProjectActiveSession | undefined {
  const t3ProjectId = thread.projectId ?? projectThread.t3ProjectId;
  if (!t3ProjectId) return undefined;
  const projectId = projectThread.projectId ?? findProjectId(hostId, t3ProjectId);
  const state = listedThreadState(thread);
  if (!projectId || !isActiveAgentRunState(state)) return undefined;
  // Untracked threads have no stored link, so the web link is derived from a launch link on the same host (#BIT-219).
  const link =
    httpLinkOrUndefined(thread.link) ?? untrackedThreadWebLink(webLinkTemplates.get(hostId), thread.threadId);
  return {
    threadId: thread.threadId,
    projectId,
    hostId,
    t3ProjectId,
    state,
    ...omitFalsy({
      title: thread.title ?? projectThread.title,
      link,
      model: thread.model ?? projectThread.model,
      updatedAt: thread.updatedAt,
      orphanOfTaskId,
    }),
  };
}

/** Active sessions of the organisation's projects: task runs first, then threads without a task run. */
export function buildActiveSessions(sources: ActiveSessionSources): T3ProjectActiveSession[] {
  const { runs, hosts, mappings, projectThreads } = sources;
  const { webLinkTemplates } = hosts;
  const findProjectId = buildProjectLookup(mappings);
  const projectThreadByKey = new Map(
    projectThreads.map((thread) => [compositeThreadKey(thread.hostId, thread.threadId), thread]),
  );
  const tracked = runs
    .map((run) => trackedSession(run, sources, findProjectId))
    .filter((session) => session !== undefined);
  const trackedKeys = new Set(tracked.map((session) => compositeThreadKey(session.hostId, session.threadId)));
  const orphanContext = { runs, tasksById: sources.tasksById, projectsById: sources.projectsById };

  const untracked = [...hosts.byId].flatMap(([hostId, { threadsById }]) =>
    [...threadsById.values()]
      .filter((thread) => !trackedKeys.has(compositeThreadKey(hostId, thread.threadId)))
      .map((thread) => {
        const projectThread = projectThreadByKey.get(compositeThreadKey(hostId, thread.threadId)) ?? {};
        const orphanOfTaskId = findOrphanSiblingTaskId(hostId, thread, orphanContext);
        return untrackedSession(hostId, thread, projectThread, { findProjectId, webLinkTemplates, orphanOfTaskId });
      })
      .filter((session) => session !== undefined),
  );
  return [...tracked, ...untracked];
}
