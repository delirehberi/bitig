import type { T3HostConnectionStatus, T3RemoteProject } from "@bitig/core";
import { encodeSelection, hostDisplayName, isListedRemoteProject } from "./utils";

/**
 * One option group per host. A saved selection that no host lists is added first, so the select
 * still shows it.
 */
export function RemoteProjectOptions({
  hosts,
  remoteProjectsByHost,
  saved,
}: {
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly remoteProjectsByHost: Record<string, T3RemoteProject[]>;
  readonly saved:
    | { readonly value: string; readonly t3ProjectId: string; readonly t3ProjectTitle: string }
    | undefined;
}) {
  return (
    <>
      {saved && !isListedRemoteProject(hosts, remoteProjectsByHost, saved.t3ProjectId) && (
        <option value={saved.value}>
          {saved.t3ProjectTitle} ({saved.t3ProjectId})
        </option>
      )}
      {hosts.map((host) => {
        const hostProjects = remoteProjectsByHost[host.id] ?? [];
        if (hostProjects.length === 0) return null;
        return (
          <optgroup key={host.id} label={hostDisplayName(host)}>
            {hostProjects.map((remote) => {
              const value = encodeSelection(host.id, remote.id);
              return (
                <option key={value} value={value}>
                  {remote.displayName ?? remote.title}
                  {remote.workspaceRoot ? ` — ${remote.workspaceRoot}` : ""}
                </option>
              );
            })}
          </optgroup>
        );
      })}
    </>
  );
}
