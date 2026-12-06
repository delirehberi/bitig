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

/**
 * Displays a project's T3 host and folder link in the project detail modal (#BIT-148, #BIT-152):
 * organisation owners can register, unregister, or reattach the host folder, while non-owners
 * see the bound T3 project read-only.
 */
export function ProjectT3Panel({
  project,
  canManageHostFolder = false,
  activeSessionsCount = 0,
  onMappingChange,
}: ProjectT3PanelProps) {
  const [connection, setConnection] = useState<T3ConnectionStatus | null>(null);
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  const [mapping, setMapping] = useState<T3ProjectMapping | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  // Bumped after the host folder link changes so connection and mappings stay in sync.
  const [reloadKey, setReloadKey] = useState(0);

  const hasUsableHost =
    Boolean(connection?.connected && !connection.expired) || hosts.some((h) => !h.expired);
  const isConnected = hasUsableHost;
  const isMapped = mapping !== undefined;

  useEffect(() => {
    const controller = new AbortController();
    const loadHostsPromise =
      "fetchT3Hosts" in t3Service && typeof t3Service.fetchT3Hosts === "function"
        ? Promise.resolve(t3Service.fetchT3Hosts(controller.signal)).catch(
            (): T3HostConnectionStatus[] => [],
          )
        : Promise.resolve<T3HostConnectionStatus[]>([]);

    void Promise.all([
      fetchT3Connection(controller.signal, { projectId: project.id }).catch(
        (): T3ConnectionStatus => ({ connected: false }),
      ),
      fetchT3ProjectMappings(controller.signal).catch((): T3ProjectMapping[] => []),
      loadHostsPromise,
    ])
      .then(([conn, mappings, loadedHosts]) => {
        if (controller.signal.aborted) return;
        const safeHosts = Array.isArray(loadedHosts) ? loadedHosts : [];
        const projectMapping = mappings.find((m) => m.projectId === project.id);
        setConnection(conn);
        setHosts(safeHosts);
        setMapping(projectMapping);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [project.id, reloadKey]);

  const boundHost = mapping
    ? mapping.hostId
      ? hosts.find((h) => h.id === mapping.hostId)
      : hosts.length === 1
        ? hosts[0]
        : undefined
    : undefined;
  const boundHostLabel = boundHost
    ? (boundHost.label?.trim() ? boundHost.label.trim() : boundHost.mcpUrl || boundHost.id)
    : connection?.label ?? connection?.mcpUrl;

  let gateReason: string | null = null;
  if (!isConnected) {
    gateReason =
      connection?.expired || (hosts.length > 0 && hosts.every((h) => h.expired))
        ? "T3 OAuth token has expired. Reconnect in Settings."
        : "Connect a T3 Code host in Settings to link this project.";
  } else if (!isMapped) {
    gateReason = canManageHostFolder
      ? `Register a folder on the T3 host above, or map "${project.name}" to an existing T3 project in Settings.`
      : `Map project "${project.name}" to a T3 project in Settings first.`;
  }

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

      {!isLoading && isConnected && canManageHostFolder && (
        <ProjectHostFolder
          project={project}
          mapping={mapping}
          hosts={hosts.length > 0 ? hosts : undefined}
          activeSessionsCount={activeSessionsCount}
          onMappingChange={(next) => {
            setMapping(next);
            setReloadKey((key) => key + 1);
            onMappingChange?.(next);
          }}
        />
      )}

      {!isLoading && !canManageHostFolder && mapping && (
        <div
          data-testid="project-bound-host-readonly"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rule bg-paper px-2.5 py-2 text-xs text-ink-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <FolderOpen size={ICON_SIZE} aria-hidden="true" />
            <span>
              Bound to T3 project <strong className="font-semibold text-ink">{mapping.t3ProjectTitle}</strong>
            </span>
            {(boundHostLabel ?? mapping.hostId) && (
              <span className="inline-flex items-center gap-1 rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink">
                <Server size={10} aria-hidden="true" />
                {boundHostLabel ?? mapping.hostId}
              </span>
            )}
          </div>
          {mapping.workspaceRoot && (
            <code className="rounded-xs bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
              {mapping.workspaceRoot}
            </code>
          )}
        </div>
      )}

      {isLoading ? (
        <p className="m-0 text-xs text-ink-3">Loading T3…</p>
      ) : gateReason ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
          <span>{gateReason}</span>
          <Link href={hrefFor({ name: "settings" })} className="text-xs font-semibold text-accent-ink underline">
            Open Settings
          </Link>
        </div>
      ) : null}
    </section>
  );
}
