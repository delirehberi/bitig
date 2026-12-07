import { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import type { T3HostConnectionStatus } from "@bitig/core";
import { fetchT3Hosts } from "../../../services/t3";
import { DEFAULT_SCOPE, ModelLevelsScope } from "./ModelLevelsScope";

interface ModelLevelsSectionProps {
  readonly orgSlug: string;
  /** Hosts come from the active organisation; another organisation shows a hint instead. */
  readonly isActiveOrg: boolean;
}

/**
 * Model levels (BIT-296, owners only): every catalog model mapped to a run level, per host or as the
 * org-wide default. Suggested models are never used to launch or fail over until confirmed here.
 */
export function ModelLevelsSection({ orgSlug, isActiveOrg }: ModelLevelsSectionProps) {
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  // Unknown until the host list arrives, so the grid does not load the default scope first.
  const [scope, setScope] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!isActiveOrg) return;
    const controller = new AbortController();
    fetchT3Hosts(controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        const usable = loaded.filter((host) => !host.expired);
        setHosts(usable);
        // Failover runs per host, so open the first host rather than the default.
        setScope((current) => current ?? usable[0]?.id ?? DEFAULT_SCOPE);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // The org-wide default can still be edited without the host list.
        console.warn("Could not load T3 hosts", err);
        setScope((current) => current ?? DEFAULT_SCOPE);
      });
    return () => {
      controller.abort();
    };
  }, [isActiveOrg]);

  return (
    <section
      aria-labelledby="org-model-levels-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2
        id="org-model-levels-heading"
        className="m-0 mb-1 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <Layers size={16} aria-hidden="true" className="text-accent-ink" />
        Model levels
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Which models run at each level. Models on the same level count as equivalent: when a provider hits its limit, a
        run continues on the next provider in the failover order at the same level. Suggested models are only used once
        you confirm them. The first confirmed model of the first provider is the level&apos;s launch model.
      </p>
      {!isActiveOrg && (
        <p className="m-0 text-xs text-ink-3">Switch to this organisation to map its hosts&apos; models.</p>
      )}
      {isActiveOrg && scope === undefined && <p className="m-0 text-xs text-ink-3">Loading hosts…</p>}
      {isActiveOrg && scope !== undefined && (
        <ModelLevelsScope key={scope} orgSlug={orgSlug} hosts={hosts} scope={scope} onScope={setScope} />
      )}
    </section>
  );
}
