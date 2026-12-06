import type { Project, T3HostConnectionStatus, T3ProjectMapping } from "@bitig/core";
import { HostStatusBadge } from "./HostStatusBadge";
import { ProjectKeyChip } from "./ProjectKeyChip";
import { hostDisplayName, resolveHostForMapping } from "./utils";

function BoundHost({
  host,
  mapping,
}: {
  readonly host: T3HostConnectionStatus | undefined;
  readonly mapping: T3ProjectMapping | undefined;
}) {
  if (host) {
    return (
      <>
        <span className="rounded-md border border-rule bg-paper-2 px-2.5 py-1 font-mono text-xs text-ink">
          {hostDisplayName(host)}
        </span>
        <HostStatusBadge host={host} />
      </>
    );
  }
  if (!mapping?.hostId) return null;
  return (
    <span className="rounded-md border border-rule bg-paper-2 px-2.5 py-1 font-mono text-xs text-ink-3">
      Host {mapping.hostId} (disconnected)
    </span>
  );
}

export function MemberProjectRow({
  project,
  hosts,
  mappings,
}: {
  readonly project: Project;
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly mappings: readonly T3ProjectMapping[];
}) {
  const currentMapping = mappings.find((m) => m.projectId === project.id);
  return (
    <div
      data-testid={`member-project-host-${project.id}`}
      className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-col">
        <span className="text-sm font-semibold text-ink">
          {project.name}
          {project.key && <ProjectKeyChip projectKey={project.key} />}
        </span>
        {currentMapping ? (
          <span className="text-xs text-ink-2">
            Folder:{" "}
            <code className="font-mono text-ink">
              {currentMapping.workspaceRoot ?? currentMapping.t3ProjectTitle}
            </code>
          </span>
        ) : (
          <span className="text-xs text-ink-3">Not bound to a T3 host</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <BoundHost host={resolveHostForMapping(hosts, currentMapping)} mapping={currentMapping} />
      </div>
    </div>
  );
}
