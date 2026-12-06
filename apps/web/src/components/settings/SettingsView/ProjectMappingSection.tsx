import { Link2, RefreshCw } from "lucide-react";
import type { Project } from "@bitig/core";
import { ProjectMappingRow } from "./ProjectMappingRow";
import type { T3Settings } from "./useT3Settings";

function RefreshProjectsButton({ settings }: { readonly settings: T3Settings }) {
  const { isProjectsLoading, loadRemoteProjectsForHosts } = settings.remote;
  return (
    <button
      type="button"
      onClick={() => {
        void loadRemoteProjectsForHosts(settings.data.hosts);
      }}
      disabled={isProjectsLoading}
      className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-medium text-ink-2 hover:bg-paper-3 disabled:opacity-50"
    >
      <RefreshCw size={13} aria-hidden="true" />
      Refresh T3 projects
    </button>
  );
}

export function ProjectMappingSection({
  settings,
  projects,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
}) {
  const hasUsableHost = settings.data.hosts.some((h) => !h.expired);
  return (
    <section
      aria-labelledby="t3-mapping-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="t3-mapping-heading"
            className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink"
          >
            <Link2 size={18} aria-hidden="true" className="text-accent-ink" />
            Project Mapping
          </h2>
          <p className="m-0 text-xs text-ink-2">
            Link each Bitig project to an existing T3 project from{" "}
            <code className="font-mono">t3_project_list</code>. To register a new folder on a
            host, create a project or open the project&apos;s T3 panel (owners only). Bitig never edits or clones
            T3 projects, and never creates or deletes files on the host.
          </p>
        </div>

        {hasUsableHost && <RefreshProjectsButton settings={settings} />}
      </div>

      {projects.length === 0 ? (
        <p className="m-0 text-sm text-ink-3">No active Bitig projects to map.</p>
      ) : (
        <div className="divide-y divide-rule rounded-md border border-rule">
          {projects.map((project) => (
            <ProjectMappingRow key={project.id} project={project} settings={settings} />
          ))}
        </div>
      )}
    </section>
  );
}
