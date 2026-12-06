import { useCallback, useEffect, useRef, useState } from "react";
import type { Project, ProjectT3Thread } from "@bitig/core";
import {
  fetchProjectT3Threads,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3ProjectMappings,
} from "../../services/t3";
import { errorMessage } from "./conversation-model";

interface LoadedConversations {
  /** A T3 account connection or a usable host exists. */
  readonly isConnected: boolean;
  /** Projects with a T3 mapping and a usable host; only these can start or continue conversations. */
  readonly readyProjectIds: ReadonlySet<string>;
  readonly threads: readonly ProjectT3Thread[];
}

const NO_READY_PROJECTS: ReadonlySet<string> = new Set();
const NO_THREADS: readonly ProjectT3Thread[] = [];

/**
 * Loads T3 access for the projects and their threads. A project's threads are read only when it is
 * mapped to a T3 project on a usable host, the same gate the project panel uses (#BIT-127).
 */
async function loadConversations(projects: readonly Project[], signal: AbortSignal): Promise<LoadedConversations> {
  const [connection, mappings, hosts] = await Promise.all([
    fetchT3Connection(signal),
    fetchT3ProjectMappings(signal),
    fetchT3Hosts(signal),
  ]);
  const hasAccountConnection = connection.connected && !connection.expired;
  const isConnected = hasAccountConnection || hosts.some((host) => !host.expired);

  const readyProjects = projects.filter((project) => {
    const mapping = mappings.find((item) => item.projectId === project.id);
    if (!mapping) return false;
    const boundHost = mapping.hostId
      ? hosts.find((host) => host.id === mapping.hostId)
      : hosts.length === 1
        ? hosts[0]
        : undefined;
    return hasAccountConnection || (boundHost !== undefined && !boundHost.expired);
  });
  if (readyProjects.length === 0) {
    return { isConnected, readyProjectIds: NO_READY_PROJECTS, threads: NO_THREADS };
  }

  const threadLists = await Promise.all(
    readyProjects.map((project) => fetchProjectT3Threads(project.id, signal, { includeArchived: true })),
  );
  return {
    isConnected,
    readyProjectIds: new Set(readyProjects.map((project) => project.id)),
    threads: threadLists.flat(),
  };
}

export interface ConversationThreadsState {
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly isConnected: boolean;
  readonly readyProjectIds: ReadonlySet<string>;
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

  return {
    isLoading: enabled && loaded === null && loadError === null,
    loadError: enabled ? loadError : null,
    isConnected: loaded?.isConnected ?? false,
    readyProjectIds: loaded?.readyProjectIds ?? NO_READY_PROJECTS,
    threads: loaded?.threads ?? NO_THREADS,
    upsertThread,
  };
}
