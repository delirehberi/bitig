import { CheckCircle2, Server } from "lucide-react";
import type { Project, T3HostConnectionStatus } from "@bitig/core";
import { ConnectHostForm } from "./ConnectHostForm";
import { HostCard } from "./HostCard";
import { HostStatusBadge } from "./HostStatusBadge";
import type { T3Settings } from "./useT3Settings";
import { projectsBoundToHost } from "./utils";

function ConnectionSummary({ hosts }: { readonly hosts: readonly T3HostConnectionStatus[] }) {
  if (hosts.length === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-pill border border-rule bg-paper-2 px-3 py-1 text-xs font-medium text-ink-3">
        Not connected
      </span>
    );
  }
  if (hosts.length === 1 && hosts[0]) return <HostStatusBadge host={hosts[0]} />;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill border border-accent/30 bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink">
      <CheckCircle2 size={13} aria-hidden="true" />
      {String(hosts.length)} hosts connected
    </span>
  );
}

function HostList({
  settings,
  projects,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
}) {
  const { hosts, mappings, isLoading } = settings.data;
  if (isLoading) {
    return (
      <p role="status" className="m-0 text-sm text-ink-3">
        Loading T3 Code hosts…
      </p>
    );
  }
  if (hosts.length === 0) {
    return (
      <p className="m-0 rounded-md border border-rule bg-paper-2 px-4 py-3 text-xs text-ink-2">
        No T3 Code hosts connected yet. Connect a host below to bind project folders and launch T3 sessions.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3" aria-label="Connected T3 hosts">
      {hosts.map((host) => (
        <HostCard
          key={host.id}
          host={host}
          boundProjects={projectsBoundToHost(host, { hostCount: hosts.length, projects, mappings })}
          actions={settings.hostActions}
        />
      ))}
    </div>
  );
}

export function HostsSection({
  settings,
  projects,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
}) {
  const { hosts, isLoading } = settings.data;
  return (
    <section
      aria-labelledby="t3-connection-heading"
      className="flex flex-col gap-5 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2
            id="t3-connection-heading"
            className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink"
          >
            <Server size={18} aria-hidden="true" className="text-accent-ink" />
            T3 Code Host
          </h2>
          <p className="m-0 text-xs text-ink-2">
            Authorize Bitig as an OAuth 2.1 PKCE client against each T3 Code{" "}
            <code className="font-mono">/mcp</code> endpoint in your organisation. Tokens are encrypted with
            AES-256-GCM at rest in D1. Disconnecting a host is refused while sessions run on it.
          </p>
        </div>

        <ConnectionSummary hosts={hosts} />
      </div>

      <HostList settings={settings} projects={projects} />

      <ConnectHostForm
        hasConnectedHost={hosts.length > 0}
        isLoading={isLoading}
        actions={settings.hostActions}
      />
    </section>
  );
}
