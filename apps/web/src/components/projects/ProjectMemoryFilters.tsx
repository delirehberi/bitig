import type { SyntheticEvent } from "react";
import { Search, X } from "lucide-react";
import type { ProjectMemoryEntry } from "@bitig/core";
import type { MemoryStatusFilter } from "./memory-draft";
import type { useMemorySearch } from "./memory-hooks";

export const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";

interface MemorySearchFormProps {
  readonly search: ReturnType<typeof useMemorySearch>;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

export function MemorySearchForm({ search, onSubmit }: MemorySearchFormProps) {
  return (
    <form className="flex items-center gap-1.5" onSubmit={onSubmit} role="search" aria-label="Search project memory">
      <div className="relative flex-1">
        <Search
          size={13}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3"
        />
        <input
          type="search"
          aria-label="Search memory entries"
          value={search.input}
          placeholder="Search memory by keyword or meaning..."
          onChange={(e) => {
            search.changeInput(e.target.value);
          }}
          className="w-full rounded-md border border-rule bg-paper py-1.5 pr-7 pl-8 text-xs text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        />
        {search.input.length > 0 && (
          <button
            type="button"
            onClick={search.clear}
            aria-label="Clear memory search"
            className="absolute top-1/2 right-2 -translate-y-1/2 text-ink-3 hover:text-ink"
          >
            <X size={12} />
          </button>
        )}
      </div>
      <button type="submit" disabled={search.isSearching} className={ACTION_CLASS}>
        {search.isSearching ? "Searching..." : "Search"}
      </button>
    </form>
  );
}

function statusTabsFor(entries: readonly ProjectMemoryEntry[]) {
  const count = (predicate: (entry: ProjectMemoryEntry) => boolean): number => entries.filter(predicate).length;
  const tabs: readonly { readonly id: MemoryStatusFilter; readonly label: string; readonly count: number }[] = [
    { id: "all", label: "All", count: entries.length },
    { id: "active", label: "Active", count: count((item) => item.status === "active") },
    { id: "needs_verify", label: "Needs verify", count: count((item) => item.status === "needs_verify") },
    { id: "contradictions", label: "Contradictions", count: count((item) => Boolean(item.contradiction)) },
    { id: "superseded", label: "Superseded", count: count((item) => item.status === "superseded") },
  ];
  return tabs;
}

interface MemoryStatusTabsProps {
  readonly entries: readonly ProjectMemoryEntry[];
  readonly statusFilter: MemoryStatusFilter;
  readonly onSelect: (status: MemoryStatusFilter) => void;
}

export function MemoryStatusTabs({ entries, statusFilter, onSelect }: MemoryStatusTabsProps) {
  const statusTabs = statusTabsFor(entries);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
      {statusTabs.map((tab) => {
        const selected = statusFilter === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              onSelect(tab.id);
            }}
            className={`inline-flex items-center gap-1 rounded-pill border px-2.5 py-0.5 text-2xs font-semibold transition-colors ${
              selected
                ? "border-accent bg-accent-soft text-accent-ink"
                : tab.id === "contradictions" && tab.count > 0
                  ? "border-danger/40 bg-danger-soft text-danger hover:opacity-90"
                  : "border-rule bg-paper text-ink-2 hover:text-ink"
            }`}
          >
            {tab.label} <span className="font-mono text-2xs opacity-80">{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}

interface MemoryTagFilterProps {
  readonly allTags: readonly string[];
  readonly tagFilter: string;
  readonly onSelect: (tag: string) => void;
  /** Offered when any search or filter is active. */
  readonly onClear: (() => void) | undefined;
}

export function MemoryTagFilter({ allTags, tagFilter, onSelect, onClear }: MemoryTagFilterProps) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by tag">
      <span className="mr-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">Tags:</span>
      {allTags.map((tag) => {
        const selected = tagFilter.toLowerCase() === tag.toLowerCase();
        return (
          <button
            key={tag}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              onSelect(selected ? "" : tag);
            }}
            className={`rounded-pill border px-2 py-0.5 text-2xs font-medium transition-colors ${
              selected
                ? "border-accent bg-accent-soft text-accent-ink"
                : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
            }`}
          >
            {tag}
          </button>
        );
      })}
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="ml-1 text-2xs font-semibold text-accent-ink underline hover:opacity-80"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
