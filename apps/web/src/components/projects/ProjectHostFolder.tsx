import { AlertTriangle } from "lucide-react";
import type { Project, T3HostConnectionStatus, T3ProjectMapping } from "@bitig/core";
import { BoundHostFolderView } from "./BoundHostFolderView";
import { RegisterHostFolderForm } from "./RegisterHostFolderForm";
import { useProjectHostFolderController } from "./useProjectHostFolderController";

interface ProjectHostFolderProps {
  readonly project: Project;
  readonly mapping: T3ProjectMapping | undefined;
  /** Called with the new link after registering, or `undefined` after unregistering. */
  readonly onMappingChange: (mapping: T3ProjectMapping | undefined) => void;
  /** Connected T3 hosts in the organisation (#BIT-152). */
  readonly hosts?: readonly T3HostConnectionStatus[] | undefined;
  /** Count of active T3 sessions running on this project (#BIT-152). Blocks detach/reattach while > 0. */
  readonly activeSessionsCount?: number | undefined;
}

/**
 * Owner controls for the project's folder on a connected T3 host (#BIT-148, #BIT-152): register
 * an existing folder as the project's T3 project, detach/unregister it (blocked while sessions
 * run), or reattach it on another host. Bitig never creates or deletes files on the host.
 */
export function ProjectHostFolder(props: ProjectHostFolderProps) {
  const { project, mapping, onMappingChange, hosts, activeSessionsCount = 0 } = props;
  const ctrl = useProjectHostFolderController({ project, mapping, hosts, onMappingChange });

  return (
    <div className="flex flex-col gap-2 rounded-md border border-rule bg-paper p-2.5">
      {mapping ? (
        <BoundHostFolderView
          project={project}
          mapping={mapping}
          hosts={hosts}
          activeSessionsCount={activeSessionsCount}
          ctrl={ctrl}
        />
      ) : (
        <RegisterHostFolderForm project={project} hosts={hosts} ctrl={ctrl} />
      )}
      {ctrl.error && (
        <div
          role="alert"
          className="flex items-start gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
        >
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{ctrl.error}</span>
        </div>
      )}
      {ctrl.notice && (
        <p role="status" className="m-0 text-xs text-ink-2">
          {ctrl.notice}
        </p>
      )}
    </div>
  );
}
