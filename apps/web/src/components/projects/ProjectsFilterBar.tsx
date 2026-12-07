import { Archive, ArrowLeft, Hand, Plus, RefreshCw, X } from "lucide-react";
import { PROJECT_KINDS, type ProjectKind } from "@bitig/core";
import type {
  ProjectFilterState,
  ProjectT3Filter,
  ProjectTaskFilter,
} from "./projects-view-model";
import type { HostFolderNotice } from "./useProjectsT3Hosts";

const ICON_SIZE = 16;

const KIND_LABELS: Record<ProjectKind, string> = {
  hobby: "Hobby",
  paid: "Paid",
  open_source: "Open Source",
  personal: "Personal",
  internal: "Internal",
};

interface ProjectsViewHeaderProps {
  readonly isArchivedView: boolean;
  readonly archivedCount: number;
  readonly onSetArchivedView: (archived: boolean) => void;
  readonly onNewProject: () => void;
}

function HeaderActions({
  isArchivedView,
  archivedCount,
  onSetArchivedView,
  onNewProject,
}: ProjectsViewHeaderProps) {
  if (isArchivedView) {
    return (
      <button
        type="button"
        onClick={() => {
          onSetArchivedView(false);
        }}
        className="inline-flex items-center gap-2 rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <ArrowLeft size={ICON_SIZE} />
        Back to Projects
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          onSetArchivedView(true);
        }}
        className="inline-flex items-center gap-2 rounded-md border border-rule bg-paper px-3 py-2 text-sm font-semibold text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <Archive size={ICON_SIZE} />
        Archived ({archivedCount})
      </button>
      <button
        type="button"
        onClick={onNewProject}
        className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 focus-visible:outline-focus"
      >
        <Plus size={ICON_SIZE} />
        New Project
      </button>
    </>
  );
}

export function ProjectsViewHeader(props: ProjectsViewHeaderProps) {
  return (
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-ink">
          {props.isArchivedView ? "Archived Projects" : "Projects"}
        </h1>
        <p className="m-0 text-sm text-ink-2">
          {props.isArchivedView
            ? "Recover archived workspaces or remove them permanently"
            : "Manage your workspaces and high-level goals"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 self-start">
        <HeaderActions {...props} />
      </div>
    </div>
  );
}

interface FilterSelectsProps {
  readonly activeCount: number;
  readonly activeT3ProjectCount: number;
  readonly filters: ProjectFilterState;
  readonly onKindChange: (next: ProjectKind | "") => void;
  readonly onTaskFilterChange: (next: ProjectTaskFilter) => void;
  readonly onT3FilterChange: (next: ProjectT3Filter) => void;
}

function KindFilterSelect({
  activeCount,
  kindFilter,
  onKindChange,
}: {
  readonly activeCount: number;
  readonly kindFilter: ProjectKind | "";
  readonly onKindChange: (next: ProjectKind | "") => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
      <span>Kind:</span>
      <select
        value={kindFilter}
        onChange={(e) => {
          onKindChange(e.target.value as ProjectKind | "");
        }}
        className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
      >
        <option value="">All Kinds ({activeCount})</option>
        {PROJECT_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_LABELS[k]}
          </option>
        ))}
      </select>
    </label>
  );
}

function FilterSelects(props: FilterSelectsProps) {
  return (
    <>
      <KindFilterSelect
        activeCount={props.activeCount}
        kindFilter={props.filters.kindFilter}
        onKindChange={props.onKindChange}
      />

      <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
        <span>Tasks:</span>
        <select
          value={props.filters.taskFilter}
          onChange={(e) => {
            props.onTaskFilterChange(e.target.value as ProjectTaskFilter);
          }}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
        >
          <option value="">All Statuses</option>
          <option value="open">Has open tasks</option>
          <option value="done">All tasks done</option>
          <option value="empty">No tasks</option>
        </select>
      </label>

      <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
        <span>T3:</span>
        <select
          value={props.filters.t3Filter}
          onChange={(e) => {
            props.onT3FilterChange(e.target.value as ProjectT3Filter);
          }}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
        >
          <option value="">All Sessions</option>
          <option value="active">Active in T3 ({props.activeT3ProjectCount})</option>
          <option value="idle">No active session</option>
        </select>
      </label>
    </>
  );
}

export interface ProjectsFilterBarProps extends FilterSelectsProps {
  readonly needsHumanProjectCount: number;
  readonly isRefreshingT3: boolean;
  readonly onToggleNeedsHuman: () => void;
  readonly onRefreshT3: () => void;
}

export function ProjectsFilterBar(props: ProjectsFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-paper p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelects {...props} />
        <button
          type="button"
          aria-pressed={props.filters.needsHumanOnly}
          onClick={props.onToggleNeedsHuman}
          title="Show only projects with tasks waiting on a person"
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
            props.filters.needsHumanOnly
              ? "border-accent/30 bg-accent-soft text-accent-ink"
              : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
          }`}
        >
          <Hand size={14} aria-hidden="true" />
          Needs you ({props.needsHumanProjectCount})
        </button>
      </div>

      <button
        type="button"
        onClick={props.onRefreshT3}
        disabled={props.isRefreshingT3}
        aria-label="Refresh T3 sessions"
        title="Check live T3 Code session status"
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 transition-colors hover:text-ink disabled:opacity-50 focus-visible:outline-focus"
      >
        <RefreshCw size={13} aria-hidden="true" />
        Refresh T3
      </button>
    </div>
  );
}

export function HostFolderNoticeBanner({
  notice,
  onDismiss,
}: {
  readonly notice: HostFolderNotice;
  readonly onDismiss: () => void;
}) {
  const isError = notice.tone === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={`flex items-start justify-between gap-3 rounded-md border p-4 text-sm font-medium ${
        isError ? "border-danger/30 bg-danger-soft text-danger" : "border-rule bg-paper-2 text-ink"
      }`}
    >
      <span>{notice.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="text-ink-3 transition-colors hover:text-ink"
      >
        <X size={ICON_SIZE} />
      </button>
    </div>
  );
}
