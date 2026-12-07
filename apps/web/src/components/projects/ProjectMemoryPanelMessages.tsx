import { Plus } from "lucide-react";
import { ACTION_CLASS } from "./ProjectMemoryFilters";

const ICON_SIZE = 12;

export function MemoryPanelHeader({ onCreate }: { readonly onCreate: (() => void) | undefined }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 id="project-memory-title" className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Project memory
        </h3>
        <p className="m-0 mt-0.5 text-2xs text-ink-3">
          Shared conventions, architecture, decisions, and gotchas for agents and teammates.
        </p>
      </div>
      {onCreate && (
        <button type="button" onClick={onCreate} className={ACTION_CLASS}>
          <Plus size={ICON_SIZE} aria-hidden="true" />
          New entry
        </button>
      )}
    </div>
  );
}

interface MemoryPanelStatusProps {
  /** The query whose results are shown, or "" when nothing was searched or a search is running. */
  readonly shownQuery: string;
  readonly resultCount: number;
  readonly notice: string | null;
  readonly error: string | null;
}

export function MemoryPanelStatus({ shownQuery, resultCount, notice, error }: MemoryPanelStatusProps) {
  return (
    <>
      {shownQuery.length > 0 && (
        <p className="m-0 text-2xs text-ink-3">
          Showing {resultCount} {resultCount === 1 ? "result" : "results"} for &ldquo;{shownQuery}&rdquo;.
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 text-2xs font-medium text-ok">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {error}
        </p>
      )}
    </>
  );
}

export function MemoryEmptyState({ hasFilters }: { readonly hasFilters: boolean }) {
  return (
    <p className="m-0 rounded-md border border-dashed border-rule bg-paper-2 p-4 text-center text-xs text-ink-3">
      {hasFilters
        ? "No memory entries match the current search or filters."
        : "No project memory entries yet. Add conventions, decisions, or gotchas so agents stop re-reading the codebase."}
    </p>
  );
}
