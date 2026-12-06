import { useEffect, useState } from "react";
import type {
  ProviderHealthEntry,
  StorageMode,
  T3HostConnectionStatus,
  T3IdeasWorkspace,
  T3ProjectMapping,
} from "@bitig/core";
import { loadT3Settings } from "./load-settings";
import type { SetMessage } from "./types";
import type { RemoteProjectsState } from "./useRemoteProjects";
import { errorMessage } from "./utils";

function useT3Records(mode: StorageMode) {
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  const [mappings, setMappings] = useState<T3ProjectMapping[]>([]);
  const [ideasWorkspace, setIdeasWorkspace] = useState<T3IdeasWorkspace | null>(null);
  const [providerHealth, setProviderHealth] = useState<ProviderHealthEntry[]>([]);
  const [isLoading, setIsLoading] = useState(mode === "cloudflare");
  return {
    hosts,
    setHosts,
    mappings,
    setMappings,
    ideasWorkspace,
    setIdeasWorkspace,
    providerHealth,
    setProviderHealth,
    isLoading,
    setIsLoading,
  };
}

export function useT3SettingsData(options: {
  readonly mode: StorageMode;
  readonly isOwner: boolean;
  readonly setError: SetMessage;
  readonly loadRemoteProjectsForHosts: RemoteProjectsState["loadRemoteProjectsForHosts"];
}) {
  const { mode, isOwner, setError, loadRemoteProjectsForHosts } = options;
  const records = useT3Records(mode);
  const { setHosts, setMappings, setIdeasWorkspace, setProviderHealth, setIsLoading } = records;

  useEffect(() => {
    if (mode !== "cloudflare") {
      return;
    }
    const controller = new AbortController();

    loadT3Settings(controller.signal)
      .then(async (loaded) => {
        if (controller.signal.aborted) return;
        setHosts(loaded.hosts);
        setMappings(loaded.mappings);
        setIdeasWorkspace(loaded.ideasWorkspace);
        setProviderHealth(loaded.providerHealth);
        if (isOwner && loaded.hosts.length > 0) {
          await loadRemoteProjectsForHosts(loaded.hosts, controller.signal);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, "Could not load T3 settings."));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    isOwner,
    loadRemoteProjectsForHosts,
    mode,
    setError,
    setHosts,
    setMappings,
    setIdeasWorkspace,
    setProviderHealth,
    setIsLoading,
  ]);

  return records;
}

export type T3SettingsData = ReturnType<typeof useT3SettingsData>;
