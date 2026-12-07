import { Archive, FolderPlus, Plus, Search } from "lucide-react";

const ICON_SIZE = 16;

export function ProjectsLoadingGrid() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="h-44 animate-pulse rounded-lg border border-rule bg-paper-2"
        />
      ))}
    </div>
  );
}

function EmptyStateIcon({
  hasActiveFilters,
  isArchivedView,
}: {
  readonly hasActiveFilters: boolean;
  readonly isArchivedView: boolean;
}) {
  if (hasActiveFilters) return <Search size={24} />;
  if (isArchivedView) return <Archive size={24} />;
  return <FolderPlus size={24} />;
}

function resolveEmptyHeading(hasActiveFilters: boolean, isArchivedView: boolean): string {
  if (hasActiveFilters) return "No matching projects found";
  if (isArchivedView) return "No archived projects";
  return "No projects yet";
}

function resolveEmptyDescription(
  searchQuery: string,
  hasActiveFilters: boolean,
  isArchivedView: boolean,
): string {
  if (searchQuery) {
    return `No projects matched "${searchQuery}". Try a different search term.`;
  }
  if (hasActiveFilters) {
    return "No projects matched the selected filters.";
  }
  if (isArchivedView) {
    return "Archived projects will appear here so you can recover them anytime.";
  }
  return "Get started by creating your first project to organize your tasks.";
}

export interface ProjectsEmptyStateProps {
  readonly hasActiveFilters: boolean;
  readonly hasCategoryFilters: boolean;
  readonly isArchivedView: boolean;
  readonly searchQuery: string;
  readonly onCreateFirstProject: () => void;
  readonly onClearFilters: () => void;
}

export function ProjectsEmptyState({
  hasActiveFilters,
  hasCategoryFilters,
  isArchivedView,
  searchQuery,
  onCreateFirstProject,
  onClearFilters,
}: ProjectsEmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-paper-2 p-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-paper text-ink-3">
        <EmptyStateIcon hasActiveFilters={hasActiveFilters} isArchivedView={isArchivedView} />
      </div>
      <h3 className="m-0 mt-4 font-display text-base font-bold text-ink">
        {resolveEmptyHeading(hasActiveFilters, isArchivedView)}
      </h3>
      <p className="m-0 mt-1 max-w-sm text-xs text-ink-2">
        {resolveEmptyDescription(searchQuery, hasActiveFilters, isArchivedView)}
      </p>
      {!hasActiveFilters && !isArchivedView && (
        <button
          type="button"
          onClick={onCreateFirstProject}
          className="mt-5 inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 focus-visible:outline-focus"
        >
          <Plus size={ICON_SIZE} />
          Create your first project
        </button>
      )}
      {!isArchivedView && hasCategoryFilters && (
        <button
          type="button"
          onClick={onClearFilters}
          className="mt-4 inline-flex items-center gap-2 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
