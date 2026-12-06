import { FolderGit2 } from "lucide-react";
import type { Project, T3HostConnectionStatus } from "@bitig/core";
import { HostCardHeader } from "./HostCardHeader";
import { HostEditForm } from "./HostEditForm";
import { HostExpiryAlert } from "./HostExpiryAlert";
import type { HostActions } from "./useHostActions";
import { useHostEditor } from "./useHostEditor";
import { formatExpiryDate, hostDisplayName } from "./utils";

function HostDetails({ host }: { readonly host: T3HostConnectionStatus }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-3 border-t border-rule pt-3 text-xs sm:grid-cols-4">
      <div>
        <dt className="font-semibold text-ink-3">Connected Endpoint</dt>
        <dd className="m-0 mt-0.5 break-all font-mono text-ink">{host.mcpUrl}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink-3">Projects Root</dt>
        <dd className="m-0 mt-0.5 font-mono text-ink">{host.projectsRoot}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink-3">Token Expires</dt>
        <dd className="m-0 mt-0.5 text-ink">{formatExpiryDate(host.expiresAt)}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink-3">Granted Scope</dt>
        <dd className="m-0 mt-0.5 font-mono text-ink">{host.scope ?? "mcp:tools"}</dd>
      </div>
    </dl>
  );
}

function BoundProjects({ projects }: { readonly projects: readonly Project[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-rule pt-2.5 text-2xs text-ink-3">
      <FolderGit2 size={12} aria-hidden="true" />
      <span>Bound projects:</span>
      {projects.map((project) => (
        <span
          key={project.id}
          className="rounded-xs border border-rule bg-paper px-1.5 py-0.5 font-medium text-ink-2"
        >
          {project.name}
        </span>
      ))}
    </div>
  );
}

export function HostCard({
  host,
  boundProjects,
  actions,
}: {
  readonly host: T3HostConnectionStatus;
  readonly boundProjects: readonly Project[];
  readonly actions: HostActions;
}) {
  const editor = useHostEditor(host, actions.update);
  const name = hostDisplayName(host);

  return (
    <div
      data-testid={`t3-host-card-${host.id}`}
      className="flex flex-col gap-4 rounded-md border border-rule bg-paper-2 p-4"
    >
      <HostCardHeader host={host} name={name} actions={actions} onEdit={editor.open} />

      {(host.expiringSoon || host.expired) && (
        <HostExpiryAlert host={host} name={name} actions={actions} />
      )}

      {editor.isEditing && (
        <HostEditForm hostId={host.id} editor={editor} isSubmitting={actions.isSubmitting} />
      )}

      <HostDetails host={host} />

      {boundProjects.length > 0 && <BoundProjects projects={boundProjects} />}
    </div>
  );
}
