import type { DocsSearchEntry } from "virtual:bitig-docs-manifest";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { navigate } from "../routing/router";
import { filterSearchEntries } from "./docs-navigation";

const FIRST_RESULT_INDEX = 0;

function moveActive(current: number, delta: number, count: number): number {
  if (count === 0) return FIRST_RESULT_INDEX;
  return (current + delta + count) % count;
}

interface SearchDialogProps {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly listboxId: string;
  readonly query: string;
  readonly results: readonly DocsSearchEntry[];
  readonly activeIndex: number;
  readonly onQueryChange: (query: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly onHover: (index: number) => void;
  readonly onChoose: (entry: DocsSearchEntry) => void;
  readonly onClose: () => void;
}

function SearchResults({
  listboxId,
  results,
  activeIndex,
  onHover,
  onChoose,
}: Pick<SearchDialogProps, "listboxId" | "results" | "activeIndex" | "onHover" | "onChoose">) {
  return (
    <ul id={listboxId} role="listbox" aria-label="Search results" className="max-h-[50vh] overflow-y-auto p-2">
      {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">No matching pages.</li>}
      {results.map((entry, index) => (
        <li
          key={entry.path}
          id={`${listboxId}-${String(index)}`}
          role="option"
          aria-selected={index === activeIndex}
          onMouseEnter={() => {
            onHover(index);
          }}
          onClick={() => {
            onChoose(entry);
          }}
          className={`cursor-pointer rounded-md px-3 py-2 ${index === activeIndex ? "bg-paper-3" : ""}`}
        >
          <p className="text-sm font-semibold text-ink">{entry.title}</p>
          <p className="text-xs text-ink-3">
            {entry.sectionLabel} · {entry.description}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The modal shell: a backdrop that closes on click, a focused search input, and the result list. */
function SearchDialog(props: SearchDialogProps) {
  const { inputRef, listboxId, query, results, activeIndex, onQueryChange, onKeyDown, onClose } = props;
  const activeDescendant = results[activeIndex] ? `${listboxId}-${String(activeIndex)}` : undefined;
  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search documentation"
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        className="w-full max-w-xl overflow-hidden rounded-lg border border-rule bg-paper shadow-xl"
      >
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-activedescendant={activeDescendant}
          aria-label="Search the docs"
          placeholder="Search the docs"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className="w-full border-b border-rule bg-transparent px-4 py-3 text-sm text-ink outline-none placeholder:text-ink-3"
        />
        <SearchResults
          listboxId={listboxId}
          results={results}
          activeIndex={activeIndex}
          onHover={props.onHover}
          onChoose={props.onChoose}
        />
      </div>
    </div>
  );
}

/** Instant, client-side search over the active major version's index. */
export function DocsSearch({
  entries,
  onClose,
}: {
  readonly entries: readonly DocsSearchEntry[];
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(FIRST_RESULT_INDEX);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const results = useMemo(() => filterSearchEntries(entries, query), [entries, query]);

  function choose(entry: DocsSearchEntry): void {
    onClose();
    navigate(entry.path);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      onClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => moveActive(current, event.key === "ArrowDown" ? 1 : -1, results.length));
      return;
    }
    const chosen = results[activeIndex];
    if (event.key === "Enter" && chosen !== undefined) {
      event.preventDefault();
      choose(chosen);
    }
  }

  return (
    <SearchDialog
      inputRef={inputRef}
      listboxId={listboxId}
      query={query}
      results={results}
      activeIndex={activeIndex}
      onQueryChange={(nextQuery) => {
        setQuery(nextQuery);
        setActiveIndex(FIRST_RESULT_INDEX);
      }}
      onKeyDown={handleKeyDown}
      onHover={setActiveIndex}
      onChoose={choose}
      onClose={onClose}
    />
  );
}
