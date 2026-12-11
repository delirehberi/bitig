import { ChevronLeft } from "lucide-react";
import type { Project, ProjectKind } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { hrefFor, projectPageHref, type ProjectDetailTab } from "../../../routing/router";
import { projectRouteKey } from "../../conversations/conversation-model";
import type { TabLabel } from "./types";

const KIND_COLORS: Record<ProjectKind, string> = {
  hobby: "bg-paper-3 text-ink-2",
  paid: "bg-ok-soft text-ok",
  open_source: "bg-accent-soft text-accent-ink",
  personal: "bg-paper-3 text-ink",
  internal: "bg-rule-strong text-ink",
};

export function ProjectDetailTopBar({ project }: { readonly project: Project }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2.5 border-b border-rule pb-3">
      <Link
        href={hrefFor({ name: "projects", ...(project.archived === true ? { archived: true as const } : {}) })}
        aria-label="Back to Projects"
        className="inline-flex items-center gap-1 text-xs font-medium text-ink-3 transition-colors hover:text-ink focus-visible:outline-focus"
      >
        <ChevronLeft size={14} aria-hidden="true" />
        <span>Projects</span>
      </Link>
      <span className="min-w-0 truncate text-xs text-ink-3">
        <strong className="font-semibold text-ink">{project.name}</strong>
        {project.key && <span className="ml-2 font-mono text-ink-3">{project.key}</span>}
      </span>
    </div>
  );
}

export function ProjectDetailHeader({ project }: { readonly project: Project }) {
  return (
    <div className="mb-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span
          className={`rounded-pill px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider ${KIND_COLORS[project.kind]}`}
        >
          {project.kind.replace("_", " ")}
        </span>
        {project.key && (
          <span className="font-mono text-xs font-semibold text-ink-3" title="Key for ticket codes">
            {project.key}
          </span>
        )}
      </div>
      <h1 id="project-detail-title" className="m-0 font-display text-2xl font-bold text-ink">
        {project.name}
      </h1>
    </div>
  );
}

export function ProjectDetailTabs({
  project,
  tabs,
  activeTab,
}: {
  readonly project: Project;
  readonly tabs: readonly TabLabel[];
  readonly activeTab: ProjectDetailTab;
}) {
  const ref = projectRouteKey(project);
  return (
    <div role="tablist" aria-label="Project sections" className="mb-5 flex gap-1 border-b border-rule">
      {tabs.map(([tab, label]) => (
        <Link
          key={tab}
          href={projectPageHref(ref, tab)}
          role="tab"
          aria-selected={activeTab === tab}
          className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold no-underline ${
            activeTab === tab ? "border-accent text-accent-ink" : "border-transparent text-ink-3 hover:text-ink"
          }`}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
