import { useEffect, useState } from "react";
import type { T3ModelCapability } from "@bitig/core";
import { fetchT3Capabilities } from "../../services/t3";

const NO_CAPABILITIES: readonly T3ModelCapability[] = [];

interface CapabilitiesForProject {
  readonly projectId: string;
  readonly capabilities: readonly T3ModelCapability[];
}

/**
 * Models the project's T3 host offers. The picker stays hidden when they cannot be read, so a failed
 * lookup falls back to the thread's current model instead of blocking the conversation.
 */
export function useT3Capabilities(projectId: string | undefined): readonly T3ModelCapability[] {
  const [loaded, setLoaded] = useState<CapabilitiesForProject | null>(null);

  useEffect(() => {
    if (projectId === undefined) return;
    const controller = new AbortController();
    fetchT3Capabilities(controller.signal, { projectId }).then(
      (capabilities) => {
        if (!controller.signal.aborted) setLoaded({ projectId, capabilities });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ projectId, capabilities: NO_CAPABILITIES });
      },
    );
    return () => {
      controller.abort();
    };
  }, [projectId]);

  return loaded !== null && loaded.projectId === projectId ? loaded.capabilities : NO_CAPABILITIES;
}
