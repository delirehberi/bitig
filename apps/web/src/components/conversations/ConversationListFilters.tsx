import { Archive, Search } from "lucide-react";
import {
  DEFAULT_CONVERSATION_FILTERS,
  type ConversationFilters,
  type ConversationModeFilter,
  type ConversationStateFilter,
} from "./conversation-model";

interface ConversationListFiltersProps {
  readonly filters: ConversationFilters;
  readonly hasActiveFilters: boolean;
  readonly onFiltersChange: (filters: ConversationFilters) => void;
}

function ArchivedFilterToggle({
  showArchived,
  onToggle,
}: {
  readonly showArchived: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={showArchived}
      onClick={onToggle}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-medium transition-colors ${
        showArchived
          ? "border-accent bg-accent-soft text-accent-ink"
          : "border-rule bg-paper text-ink-2 hover:bg-paper-3"
      }`}
    >
      <Archive size={11} aria-hidden="true" />
      Archived
    </button>
  );
}

function FilterDropdownsRow({ filters, hasActiveFilters, onFiltersChange }: ConversationListFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <select
        aria-label="Filter by mode"
        value={filters.mode}
        onChange={(event) => {
          onFiltersChange({ ...filters, mode: event.target.value as ConversationModeFilter });
        }}
        className="rounded-md border border-rule bg-paper px-1.5 py-1 text-2xs text-ink-2"
      >
        <option value="all">All modes</option>
        <option value="planning">Planning</option>
        <option value="work">Work</option>
      </select>

      <select
        aria-label="Filter by state"
        value={filters.state}
        onChange={(event) => {
          onFiltersChange({ ...filters, state: event.target.value as ConversationStateFilter });
        }}
        className="rounded-md border border-rule bg-paper px-1.5 py-1 text-2xs text-ink-2"
      >
        <option value="all">All states</option>
        <option value="working">Working</option>
        <option value="waiting">Waiting for you</option>
        <option value="idle">Idle</option>
      </select>

      <ArchivedFilterToggle
        showArchived={filters.showArchived}
        onToggle={() => {
          onFiltersChange({ ...filters, showArchived: !filters.showArchived });
        }}
      />

      {hasActiveFilters && (
        <button
          type="button"
          onClick={() => {
            onFiltersChange(DEFAULT_CONVERSATION_FILTERS);
          }}
          className="rounded-md px-1.5 py-1 text-2xs text-ink-3 hover:text-ink"
        >
          Reset
        </button>
      )}
    </div>
  );
}

export function ConversationListFilters(props: ConversationListFiltersProps) {
  const { filters, onFiltersChange } = props;
  return (
    <div className="flex flex-col gap-1.5 border-b border-rule pb-2">
      <div className="relative flex items-center">
        <Search size={12} aria-hidden="true" className="pointer-events-none absolute left-2 text-ink-3" />
        <input
          type="search"
          aria-label="Search conversations"
          placeholder="Search titles\u2026"
          value={filters.query}
          onChange={(event) => {
            onFiltersChange({ ...filters, query: event.target.value });
          }}
          className="w-full rounded-md border border-rule bg-paper py-1 pl-6 pr-2 text-xs text-ink placeholder:text-ink-3"
        />
      </div>
      <FilterDropdownsRow {...props} />
    </div>
  );
}
