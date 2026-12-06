import { useCallback, useState } from "react";
import type { T3HostConnectionStatus, T3RemoteProject } from "@bitig/core";
import { fetchT3RemoteProjects } from "../../../services/t3";

async function fetchHostProjects(host: T3HostConnectionStatus, signal: AbortSignal | undefined) {
  const list = await fetchT3RemoteProjects(signal, host.id === "default" ? undefined : host.id).catch(
    (): T3RemoteProject[] => [],
  );
  return [host.id, list] as const;
}

export function useRemoteProjects() {
  const [remoteProjectsByHost, setRemoteProjectsByHost] = useState<Record<string, T3RemoteProject[]>>({});
  const [isProjectsLoading, setIsProjectsLoading] = useState(false);

  const loadRemoteProjectsForHosts = useCallback(
    async (targetHosts: readonly T3HostConnectionStatus[], signal?: AbortSignal) => {
      const activeHosts = targetHosts.filter((h) => !h.expired);
      if (activeHosts.length === 0) {
        setRemoteProjectsByHost({});
        return;
      }
      setIsProjectsLoading(true);
      try {
        const entries = await Promise.all(activeHosts.map((host) => fetchHostProjects(host, signal)));
        if (signal?.aborted) return;
        setRemoteProjectsByHost(Object.fromEntries(entries));
      } finally {
        if (!signal?.aborted) {
          setIsProjectsLoading(false);
        }
      }
    },
    [],
  );

  return { remoteProjectsByHost, setRemoteProjectsByHost, isProjectsLoading, loadRemoteProjectsForHosts };
}

export type RemoteProjectsState = ReturnType<typeof useRemoteProjects>;
