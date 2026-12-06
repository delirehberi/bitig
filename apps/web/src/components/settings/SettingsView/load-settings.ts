import type { ProviderHealthEntry, T3ConnectionStatus, T3HostConnectionStatus } from "@bitig/core";
import {
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
  fetchT3ProviderHealth,
} from "../../../services/t3";
import { synthesizeHostFromConnection } from "./utils";

/** A worker without the hosts list still reports its single connection; show that as the host. */
async function fallbackHosts(signal: AbortSignal): Promise<T3HostConnectionStatus[]> {
  const connection = await fetchT3Connection(signal).catch((): T3ConnectionStatus => ({ connected: false }));
  const synthesized = synthesizeHostFromConnection(connection);
  return synthesized ? [synthesized] : [];
}

export async function loadT3Settings(signal: AbortSignal) {
  const [loadedHosts, mappings, providerHealth, ideasWorkspace] = await Promise.all([
    fetchT3Hosts(signal).catch((): T3HostConnectionStatus[] => []),
    fetchT3ProjectMappings(signal),
    fetchT3ProviderHealth(signal).catch((): ProviderHealthEntry[] => []),
    fetchT3IdeasWorkspace(signal),
  ]);
  const hosts = loadedHosts.length > 0 ? loadedHosts : await fallbackHosts(signal);
  return { hosts, mappings, providerHealth, ideasWorkspace };
}
