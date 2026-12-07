import type { ProviderHealthEntry, T3HostConnectionStatus } from "@bitig/core";
import { Activity, RotateCcw } from "lucide-react";
import { formatFullTimestamp } from "../../domain/time-ago";
import { formatFailoverProviderName, formatLocalResetTime } from "../tasks/run-failover-labels";

export interface ProviderHealthSectionProps {
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly entries: readonly ProviderHealthEntry[];
  readonly isLoading: boolean;
  readonly canClear: boolean;
  readonly clearingKey?: string | null | undefined;
  readonly onClear?: ((entry: ProviderHealthEntry) => void) | undefined;
  readonly now?: Date | undefined;
}

function providerHealthEntryKey(entry: Pick<ProviderHealthEntry, "hostId" | "providerInstanceId" | "pool">): string {
  return `${entry.hostId}::${entry.providerInstanceId}::${entry.pool}`;
}

function hostLabel(hostId: string, hosts: readonly T3HostConnectionStatus[]): string {
  const host = hosts.find((candidate) => candidate.id === hostId);
  if (!host) return hostId;
  if (host.label && host.label.trim().length > 0) return host.label.trim();
  return host.mcpUrl;
}

function groupProviderHealthEntries(
  hosts: readonly T3HostConnectionStatus[],
  entries: readonly ProviderHealthEntry[],
): Map<string, ProviderHealthEntry[]> {
  const grouped = new Map<string, ProviderHealthEntry[]>();
  for (const host of hosts) {
    const hostEntries = entries.filter((entry) => entry.hostId === host.id);
    if (hostEntries.length > 0) grouped.set(host.id, hostEntries);
  }
  for (const entry of entries) {
    const existing = grouped.get(entry.hostId);
    if (!existing) grouped.set(entry.hostId, [entry]);
    else if (!existing.includes(entry)) existing.push(entry);
  }
  return grouped;
}

interface EntryRowProps {
  readonly entry: ProviderHealthEntry;
  readonly label: string;
  readonly canClear: boolean;
  readonly isClearing: boolean;
  readonly onClear: ((entry: ProviderHealthEntry) => void) | undefined;
  readonly now: Date;
}

function ProviderHealthEntryRow({ entry, label, canClear, isClearing, onClear, now }: EntryRowProps) {
  const providerName = formatFailoverProviderName(entry.providerInstanceId);
  const statusBadgeClass =
    entry.status === "limited"
      ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
      : "border-danger/30 bg-danger-soft text-danger";

  return (
    <div
      data-testid={`provider-health-entry-${entry.hostId}-${entry.providerInstanceId}`}
      className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink">{providerName}</span>
          <code className="rounded bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
            {entry.providerInstanceId}
          </code>
          {entry.pool !== "default" && (
            <span className="rounded bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-3">{entry.pool}</span>
          )}
          <span
            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${statusBadgeClass}`}
          >
            {entry.status === "limited" ? "Limited" : "Degraded"} until{" "}
            <time dateTime={entry.until} title={formatFullTimestamp(entry.until)} className="ml-1 font-mono">
              {formatLocalResetTime(entry.until, now)}
            </time>
          </span>
        </div>
        {entry.reason && <p className="m-0 text-2xs text-ink-3">{entry.reason}</p>}
      </div>

      {canClear && onClear && (
        <button
          type="button"
          onClick={() => {
            onClear(entry);
          }}
          disabled={isClearing}
          aria-label={`Clear ${providerName} health on ${label}`}
          className="inline-flex shrink-0 items-center gap-1 self-start rounded-md border border-rule bg-paper-2 px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-paper-3 disabled:opacity-50 sm:self-center"
        >
          <RotateCcw size={12} aria-hidden="true" />
          {isClearing ? "Clearing…" : "Clear"}
        </button>
      )}
    </div>
  );
}

interface HostGroupProps {
  readonly hostId: string;
  readonly label: string;
  readonly hostEntries: readonly ProviderHealthEntry[];
  readonly canClear: boolean;
  readonly clearingKey: string | null | undefined;
  readonly onClear: ((entry: ProviderHealthEntry) => void) | undefined;
  readonly now: Date;
}

function ProviderHealthHostGroup(props: HostGroupProps) {
  const { hostId, label, hostEntries, canClear, clearingKey, onClear, now } = props;
  return (
    <div
      data-testid={`provider-health-host-${hostId}`}
      className="flex flex-col gap-2 rounded-md border border-rule bg-paper-2 p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink">{label}</span>
        <span className="font-mono text-2xs text-ink-3">{hostId}</span>
      </div>
      <div className="divide-y divide-rule rounded-md border border-rule bg-paper">
        {hostEntries.map((entry) => {
          const key = providerHealthEntryKey(entry);
          return (
            <ProviderHealthEntryRow
              key={key}
              entry={entry}
              label={label}
              canClear={canClear}
              isClearing={clearingKey === key}
              onClear={onClear}
              now={now}
            />
          );
        })}
      </div>
    </div>
  );
}

function ProviderHealthHeader({ canClear }: { readonly canClear: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        <h2
          id="t3-provider-health-heading"
          className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink"
        >
          <Activity size={18} aria-hidden="true" className="text-accent-ink" />
          Provider Health
        </h2>
        <p className="m-0 text-xs text-ink-2">
          Providers currently paused by a usage limit or temporary error cooldown per host.
          {canClear ? " Owners can clear an entry if a limit was recorded in error." : " Read-only for members."}
        </p>
      </div>
    </div>
  );
}

/**
 * Per-host list of providers currently limited or degraded and when they recover (#BIT-301).
 * Read-only for members; organisation owners get a "Clear" button to reset a wrongly recorded entry.
 */
export function ProviderHealthSection(props: ProviderHealthSectionProps) {
  const { hosts, entries, isLoading, canClear, clearingKey, onClear, now = new Date() } = props;
  const grouped = groupProviderHealthEntries(hosts, entries);

  return (
    <section
      aria-labelledby="t3-provider-health-heading"
      data-testid="t3-provider-health-section"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <ProviderHealthHeader canClear={canClear} />
      {isLoading ? (
        <p role="status" className="m-0 text-sm text-ink-3">
          Loading provider health…
        </p>
      ) : grouped.size === 0 ? (
        <p data-testid="t3-provider-health-empty" className="m-0 text-sm text-ink-3">
          All providers are healthy — no active usage limits or cooldowns.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {[...grouped.entries()].map(([hostId, hostEntries]) => (
            <ProviderHealthHostGroup
              key={hostId}
              hostId={hostId}
              label={hostLabel(hostId, hosts)}
              hostEntries={hostEntries}
              canClear={canClear}
              clearingKey={clearingKey}
              onClear={onClear}
              now={now}
            />
          ))}
        </div>
      )}
    </section>
  );
}
