import { useEffect, useState } from "react";
import { FolderOpen, Server, Terminal } from "lucide-react";
import type {
  Project,
  T3ConnectionStatus,
  T3HostConnectionStatus,
  T3ProjectMapping,
} from "@bitig/core";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import * as t3Service from "../../services/t3";
import { fetchT3Connection, fetchT3ProjectMappings } from "../../services/t3";
import { ProjectHostFolder } from "./ProjectHostFolder";

const ICON_SIZE = 12;

interface ProjectT3PanelProps {
  readonly project: Project;
  /** Shows the owner's register/unregister controls for the project's host folder (#BIT-148). */
  readonly canManageHostFolder?: boolean | undefined;
  /** Count of active T3 sessions running on this project (#BIT-152). */
  readonly activeSessionsCount?: number | undefined;
  /** Notifies the parent when the project's host folder mapping changes (#BIT-152). */
  readonly onMappingChange?: ((mapping: T3ProjectMapping | undefined) => void) | undefined;
}

function loadT3Hosts(signal: AbortSignal): Promise<T3HostConnectionStatus[]> {
  if (!("fetchT3Hosts" in t3Service) || typeof t3Service.fetchT3Hosts !== "function") {
    return Promise.resolve([]);
  }
  return Promise.resolve(t3Service.fetchT3Hosts(signal)).catch((): T3HostConnectionStatus[] => []);
}

function useProjectT3State(projectId: string) {
  const [connection, setConnection] = useState<T3ConnectionStatus | null>(null);
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  const [mapping, setMapping] = useState<T3ProjectMapping | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetchT3Connection(controller.signal, { projectId }).catch((): T3ConnectionStatus => ({ connected: false })),
      fetchT3ProjectMappings(controller.signal).catch((): T3ProjectMapping[] => []),
      loadT3Hosts(controller.signal),
    ])
      .then(([conn, mappings, loadedHosts]) => {
        if (controller.signal.aborted) return;
        setConnection(conn);
        setHosts(Array.isArray(loadedHosts) ? loadedHosts : []);
        setMapping(mappings.find((m) => m.projectId === projectId));
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [projectId, reloadKey]);

  function applyMappingChange(next: T3ProjectMapping | undefined) {
    setMapping(next);
    setReloadKey((key) => key + 1);
  }

  return { connection, hosts, mapping, isLoading, applyMappingChange };
}

function findBoundHost(
  mapping: T3ProjectMapping | undefined,
  hosts: readonly T3HostConnectionStatus[],
): T3HostConnectionStatus | undefined {
  if (!mapping) return undefined;
  if (mapping.hostId) return hosts.find((h) => h.id === mapping.hostId);
  return hosts.length === 1 ? hosts[0] : undefined;
}

function formatHostDisplay(host: T3HostConnectionStatus): string {
  const trimmed = host.label?.trim();
  if (trimmed) return trimmed;
  return host.mcpUrl || host.id;
}

function resolveBoundHostLabel(
  mapping: T3ProjectMapping | undefined,
  hosts: readonly T3HostConnectionStatus[],
  connection: T3ConnectionStatus | null,
): string | undefined {
  const boundHost = findBoundHost(mapping, hosts);
  if (boundHost) return formatHostDisplay(boundHost);
  return connection?.label ?? connection?.mcpUrl;
}

function isUsableConnection(
  connection: T3ConnectionStatus | null,
  hosts: readonly T3HostConnectionStatus[],
): boolean {
  const connReady = Boolean(connection?.connected && !connection.expired);
  return connReady || hosts.some((h) => !h.expired);
}

function isTokenExpired(connection: T3ConnectionStatus | null, hosts: readonly T3HostConnectionStatus[]): boolean {
  if (connection?.expired) return true;
  return hosts.length > 0 && hosts.every((h) => h.expired);
}

interface GateReasonOptions {
  readonly isConnected: boolean;
  readonly isMapped: boolean;
  readonly canManageHostFolder: boolean;
  readonly projectName: string;
  readonly expired: boolean;
}

function resolveGateReason(options: GateReasonOptions): string | null {
  if (!options.isConnected) {
    return options.expired
      ? "T3 OAuth token has expired. Reconnect in Settings."
      : "Connect a T3 Code host in Settings to link this project.";
  }
  if (!options.isMapped) {
    return options.canManageHostFolder
      ? `Register a folder on the T3 host above, or map "${options.projectName}" to an existing T3 project in Settings.`
      : `Map project "${options.projectName}" to a T3 project in Settings first.`;
  }
  return null;
}

function ReadonlyBoundHostCard({
  mapping,
  hostBadge,
}: {
  readonly mapping: T3ProjectMapping;
  readonly hostBadge: string | undefined;
}) {
  return (
    <div
      data-testid="project-bound-host-readonly"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rule bg-paper px-2.5 py-2 text-xs text-ink-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <FolderOpen size={ICON_SIZE} aria-hidden="true" />
        <span>
          Bound to T3 project <strong className="font-semibold text-ink">{mapping.t3ProjectTitle}</strong>
        </span>
        {hostBadge && (
          <span className="inline-flex items-center gap-1 rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink">
            <Server size={10} aria-hidden="true" />
            {hostBadge}
          </span>
        )}
      </div>
      {mapping.workspaceRoot && (
        <code className="rounded-xs bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
          {mapping.workspaceRoot}
        </code>
      )}
    </div>
  );
}

function T3PanelStatus({ isLoading, gateReason }: { readonly isLoading: boolean; readonly gateReason: string | null }) {
  if (isLoading) return <p className="m-0 text-xs text-ink-3">Loading T3…</p>;
  if (!gateReason) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
      <span>{gateReason}</span>
      <Link href={hrefFor({ name: "settings" })} className="text-xs font-semibold text-accent-ink underline">
        Open Settings
      </Link>
    </div>
  );
}

function ProjectT3PanelBody({
  props,
  state,
  isConnected,
  hostBadge,
}: {
  readonly props: ProjectT3PanelProps;
  readonly state: ReturnType<typeof useProjectT3State>;
  readonly isConnected: boolean;
  readonly hostBadge: string | undefined;
}) {
  if (state.isLoading) return null;
  if (props.canManageHostFolder) {
    if (!isConnected) return null;
    return (
      <ProjectHostFolder
        project={props.project}
        mapping={state.mapping}
        hosts={state.hosts.length > 0 ? state.hosts : undefined}
        activeSessionsCount={props.activeSessionsCount ?? 0}
        onMappingChange={(next) => {
          state.applyMappingChange(next);
          props.onMappingChange?.(next);
        }}
      />
    );
  }
  if (!state.mapping) return null;
  return <ReadonlyBoundHostCard mapping={state.mapping} hostBadge={hostBadge} />;
}

/**
 * Displays a project's T3 host and folder link in the project detail modal (#BIT-148, #BIT-152):
 * organisation owners can register, unregister, or reattach the host folder, while non-owners
 * see the bound T3 project read-only.
 */
export function ProjectT3Panel(props: ProjectT3PanelProps) {
  const { project } = props;
  const canManageHostFolder = Boolean(props.canManageHostFolder);
  const state = useProjectT3State(project.id);
  const isConnected = isUsableConnection(state.connection, state.hosts);
  const hostBadge =
    resolveBoundHostLabel(state.mapping, state.hosts, state.connection) ?? state.mapping?.hostId;
  const gateReason = resolveGateReason({
    isConnected,
    isMapped: state.mapping !== undefined,
    canManageHostFolder,
    projectName: project.name,
    expired: isTokenExpired(state.connection, state.hosts),
  });

  return (
    <section
      aria-labelledby="project-t3-heading"
      className="mb-5 flex flex-col gap-3 rounded-md border border-rule bg-paper-2 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id="project-t3-heading"
          className="m-0 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-3"
        >
          <Terminal size={ICON_SIZE} aria-hidden="true" />
          T3 host
        </h3>
      </div>
      <ProjectT3PanelBody
        props={props}
        state={state}
        isConnected={isConnected}
        hostBadge={hostBadge}
      />
      <T3PanelStatus isLoading={state.isLoading} gateReason={gateReason} />
    </section>
  );
}
