import { useEffect, useState } from "react";
import type { T3ModelCapability } from "@bitig/core";
import { fetchT3Capabilities } from "../../services/t3";

const NO_CAPABILITIES: readonly T3ModelCapability[] = [];

/** Whose host to ask: a project's, or a host directly for a conversation without a project (#BIT-277). */
export type CapabilitiesTarget = { readonly projectId: string } | { readonly hostId: string };

interface LoadedCapabilities {
  readonly key: string;
  readonly capabilities: readonly T3ModelCapability[];
}

/**
 * Models the T3 host offers. The picker stays hidden when they cannot be read, so a failed
 * lookup falls back to the thread's current model instead of blocking the conversation.
 */
export function useT3Capabilities(target: CapabilitiesTarget | undefined): readonly T3ModelCapability[] {
  const [loaded, setLoaded] = useState<LoadedCapabilities | null>(null);
  const projectId = target && "projectId" in target ? target.projectId : undefined;
  const hostId = target && "hostId" in target ? target.hostId : undefined;
  const key = projectId !== undefined ? `project:${projectId}` : hostId !== undefined ? `host:${hostId}` : undefined;

  useEffect(() => {
    if (key === undefined) return;
    const controller = new AbortController();
    const context = projectId !== undefined ? { projectId } : hostId !== undefined ? { hostId } : undefined;
    fetchT3Capabilities(controller.signal, context).then(
      (capabilities) => {
        if (!controller.signal.aborted) setLoaded({ key, capabilities });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ key, capabilities: NO_CAPABILITIES });
      },
    );
    return () => {
      controller.abort();
    };
  }, [key, projectId, hostId]);

  return loaded !== null && loaded.key === key ? loaded.capabilities : NO_CAPABILITIES;
}
