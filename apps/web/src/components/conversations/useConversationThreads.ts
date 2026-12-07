import { useCallback, useEffect, useRef, useState } from "react";
import type { Project, ProjectT3Thread, T3HostConnectionStatus, T3IdeasWorkspace, T3ProjectMapping } from "@bitig/core";
import {
  fetchIdeaT3Threads,
  fetchProjectT3Threads,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
} from "../../services/t3";
import { errorMessage } from "./conversation-model";

interface LoadedConversations {
  /** A T3 account connection or a usable host exists. */
  readonly isConnected: boolean;
  /** Projects with a T3 mapping and a usable host; only these can start conversations. */
  readonly readyProjectIds: ReadonlySet<string>;
  /** The host the ideas workspace runs on, when conversations without a project can be started (#BIT-277). */
  readonly ideasHostId: string | undefined;
  readonly threads: readonly ProjectT3Thread[];
}

const NO_READY_PROJECTS: ReadonlySet<string> = new Set();
const NO_THREADS: readonly ProjectT3Thread[] = [];
const EMPTY_LOADED_CONVERSATIONS: LoadedConversations = {
  isConnected: false,
  readyProjectIds: NO_READY_PROJECTS,
  ideasHostId: undefined,
  threads: NO_THREADS,
};

function isProjectReadyForT3(
  projectId: string,
  mappings: readonly T3ProjectMapping[],
  hosts: readonly T3HostConnectionStatus[],
  hasAccountConnection: boolean,
): boolean {
  const mapping = mappings.find((item) => item.projectId === projectId);
  if (!mapping) return false;
  if (hasAccountConnection) return true;
  const boundHost = mapping.hostId
    ? hosts.find((host) => host.id === mapping.hostId)
    : hosts.length === 1
      ? hosts[0]
      : undefined;
  return boundHost !== undefined && !boundHost.expired;
}

function resolveIdeasHostId(
  ideasWorkspace: T3IdeasWorkspace | null,
  hosts: readonly T3HostConnectionStatus[],
  hasAccountConnection: boolean,
): string | undefined {
  if (!ideasWorkspace) return undefined;
  if (hasAccountConnection) return ideasWorkspace.hostId;
  const ideasHost = hosts.find((host) => host.id === ideasWorkspace.hostId);
  return ideasHost !== undefined && !ideasHost.expired ? ideasWorkspace.hostId : undefined;
}

/**
 * Loads T3 access for the projects and their threads. A project's threads are read when it is mapped
 * to a T3 project on a usable host, the same gate the project panel uses (#BIT-127), or when it
 * already has conversations, such as one created from an idea (#BIT-277).
 */
async function loadConversations(projects: readonly Project[], signal: AbortSignal): Promise<LoadedConversations> {
  const [connection, mappings, hosts, ideasWorkspace, ideaThreads] = await Promise.all([
    fetchT3Connection(signal),
    fetchT3ProjectMappings(signal),
    fetchT3Hosts(signal),
    fetchT3IdeasWorkspace(signal),
    fetchIdeaT3Threads(signal),
  ]);
  const hasAccountConnection = connection.connected && !connection.expired;
  const isConnected = hasAccountConnection || hosts.some((host) => !host.expired);

  const readyProjects = projects.filter((project) =>
    isProjectReadyForT3(project.id, mappings, hosts, hasAccountConnection),
  );
  const readyProjectIds = new Set(readyProjects.map((project) => project.id));
  const projectsWithThreads = projects.filter(
    (project) => readyProjectIds.has(project.id) || ideaThreads.projectIds.includes(project.id),
  );
  const threadLists = await Promise.all(
    projectsWithThreads.map((project) => fetchProjectT3Threads(project.id, signal, { includeArchived: true })),
  );
  return {
    isConnected,
    readyProjectIds: readyProjectIds.size === 0 ? NO_READY_PROJECTS : readyProjectIds,
    ideasHostId: resolveIdeasHostId(ideasWorkspace, hosts, hasAccountConnection),
    threads: [...ideaThreads.threads, ...threadLists.flat()],
  };
}

export interface ConversationThreadsState {
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly isConnected: boolean;
  readonly readyProjectIds: ReadonlySet<string>;
  /** The host that conversations without a project run on; `undefined` until an ideas workspace is usable (#BIT-277). */
  readonly ideasHostId: string | undefined;
  readonly threads: readonly ProjectT3Thread[];
  /** Inserts a thread the person just started, or replaces the same thread after a server update. */
  readonly upsertThread: (thread: ProjectT3Thread) => void;
}

/** Threads of the given projects with their T3 access, loaded once per project set. */
export function useConversationThreads(projects: readonly Project[], enabled = true): ConversationThreadsState {
  const [loaded, setLoaded] = useState<LoadedConversations | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const projectsRef = useRef(projects);
  useEffect(() => {
    projectsRef.current = projects;
  });
  const projectSetKey = projects.map((project) => project.id).join(",");

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadConversations(projectsRef.current, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setLoadError(null);
        setLoaded(result);
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(err, "Could not load conversations."));
      },
    );
    return () => {
      controller.abort();
    };
  }, [enabled, projectSetKey]);

  const upsertThread = useCallback((thread: ProjectT3Thread) => {
    setLoaded((prev) => {
      if (!prev) return prev;
      const others = prev.threads.filter((item) => item.id !== thread.id);
      return { ...prev, threads: [thread, ...others] };
    });
  }, []);

  const current = loaded ?? EMPTY_LOADED_CONVERSATIONS;
  return {
    isLoading: enabled && loaded === null && loadError === null,
    loadError: enabled ? loadError : null,
    isConnected: current.isConnected,
    readyProjectIds: current.readyProjectIds,
    ideasHostId: current.ideasHostId,
    threads: current.threads,
    upsertThread,
  };
}
