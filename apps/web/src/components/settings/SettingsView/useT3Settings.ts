import type { StorageMode } from "@bitig/core";
import { useHostActions } from "./useHostActions";
import { useMappingActions } from "./useMappingActions";
import { useProviderHealthActions } from "./useProviderHealthActions";
import { useRemoteProjects } from "./useRemoteProjects";
import { useStatusMessages } from "./useStatusMessages";
import { useT3SettingsData } from "./useT3SettingsData";

/** Everything the T3 Code tab loads and mutates. */
export function useT3Settings(mode: StorageMode, isOwner: boolean) {
  const status = useStatusMessages();
  const remote = useRemoteProjects();
  const data = useT3SettingsData({
    mode,
    isOwner,
    setError: status.setError,
    loadRemoteProjectsForHosts: remote.loadRemoteProjectsForHosts,
  });
  const hostActions = useHostActions({
    status,
    setHosts: data.setHosts,
    setRemoteProjectsByHost: remote.setRemoteProjectsByHost,
  });
  const mappingActions = useMappingActions({
    data,
    remoteProjectsByHost: remote.remoteProjectsByHost,
    setError: status.setError,
  });
  const healthActions = useProviderHealthActions(status, data.setProviderHealth);

  return { status, remote, data, hostActions, mappingActions, healthActions };
}

export type T3Settings = ReturnType<typeof useT3Settings>;
