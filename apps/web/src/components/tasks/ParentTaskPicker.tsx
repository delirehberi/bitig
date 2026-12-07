import { useId, useState } from "react";
import { X } from "lucide-react";
import { withTaskCodes, type Project, type Task } from "@bitig/core";

type CodedTask = ReturnType<typeof withTaskCodes>[number];

interface ParentTaskPickerProps {
  readonly value: string;
  readonly onChange: (parentId: string) => void;
  readonly projectId: string;
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly excludeId?: string | undefined;
  readonly disabled?: boolean;
}

const MAX_SUGGESTIONS = 8;

function buildChildrenByParent(tasks: readonly Task[]): Map<string, string[]> {
  const childrenByParent = new Map<string, string[]>();
  for (const task of tasks) {
    if (!task.parentId || task.parentId === task.id) continue;
    const list = childrenByParent.get(task.parentId);
    if (list) list.push(task.id);
    else childrenByParent.set(task.parentId, [task.id]);
  }
  return childrenByParent;
}

function enqueueChildren(
  children: readonly string[] | undefined,
  descendants: Set<string>,
  queue: string[],
): void {
  if (!children) return;
  for (const childId of children) {
    if (!descendants.has(childId)) queue.push(childId);
  }
}

function collectDescendants(rootId: string | undefined, tasks: readonly Task[]): Set<string> {
  const descendants = new Set<string>();
  if (!rootId) return descendants;
  const childrenByParent = buildChildrenByParent(tasks);
  const queue = [...(childrenByParent.get(rootId) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift();
    if (!id || descendants.has(id)) continue;
    descendants.add(id);
    enqueueChildren(childrenByParent.get(id), descendants, queue);
  }
  return descendants;
}

interface FilterOptions {
  readonly coded: readonly CodedTask[];
  readonly query: string;
  readonly projectId: string;
  readonly value: string;
  readonly excludeId: string | undefined;
  readonly descendants: ReadonlySet<string>;
}

function matchesQuery(task: CodedTask, q: string): boolean {
  if (task.code?.toLowerCase().includes(q)) return true;
  return task.title.toLowerCase().includes(q);
}

function filterParentSuggestions(opts: FilterOptions): CodedTask[] {
  if (opts.query === "") return [];
  return opts.coded
    .filter((t) => {
      if (t.projectId !== opts.projectId || t.status === "archived") return false;
      if (t.id === opts.excludeId || t.id === opts.value || opts.descendants.has(t.id)) return false;
      return matchesQuery(t, opts.query);
    })
    .slice(0, MAX_SUGGESTIONS);
}

interface ChosenParentChipProps {
  readonly selected: CodedTask | undefined;
  readonly disabled: boolean | undefined;
  readonly onClear: () => void;
}

function ChosenParentChip({ selected, disabled, onClear }: ChosenParentChipProps) {
  const isCompleted = selected !== undefined && (selected.status === "done" || selected.status === "archived");
  const displayCode = selected === undefined ? "Deleted task" : (selected.code ?? selected.title);
  const removeLabel = selected === undefined ? "task" : (selected.code ?? selected.title);

  return (
    <div
      aria-label="Chosen parent task"
      className="inline-flex max-w-full items-center gap-1.5 self-start rounded-pill border border-rule bg-paper-2 py-0.5 pr-1 pl-2 text-xs text-ink"
    >
      <span className={`font-mono font-semibold ${isCompleted ? "text-ink-3 line-through" : ""}`}>
        {displayCode}
      </span>
      {selected?.code !== undefined && (
        <span className="max-w-48 truncate text-ink-2">{selected.title}</span>
      )}
      <button
        type="button"
        onClick={onClear}
        disabled={disabled}
        aria-label={`Remove parent ${removeLabel}`}
        className="rounded-pill p-0.5 text-ink-3 hover:text-ink focus-visible:outline-focus"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

interface ParentSuggestionsListProps {
  readonly suggestions: readonly CodedTask[];
  readonly onPick: (id: string) => void;
}

function ParentSuggestionsList({ suggestions, onPick }: ParentSuggestionsListProps) {
  return (
    <ul aria-label="Matching parent tasks" className="m-0 flex list-none flex-col rounded-md border border-rule p-0">
      {suggestions.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => {
              onPick(t.id);
            }}
            className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm text-ink hover:bg-paper-2 focus-visible:outline-focus"
          >
            {t.code !== undefined && <span className="font-mono text-xs font-semibold text-ink-3">{t.code}</span>}
            <span className="truncate">{t.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface ParentSearchInputProps {
  readonly query: string;
  readonly disabled: boolean | undefined;
  readonly firstSuggestionId: string | undefined;
  readonly onQueryChange: (value: string) => void;
  readonly onPick: (id: string) => void;
}

function ParentSearchInput({
  query,
  disabled,
  firstSuggestionId,
  onQueryChange,
  onPick,
}: ParentSearchInputProps) {
  const inputId = useId();
  return (
    <>
      <label htmlFor={inputId} className="sr-only">
        Find a parent task
      </label>
      <input
        id={inputId}
        type="search"
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (firstSuggestionId !== undefined) onPick(firstSuggestionId);
        }}
        placeholder="Search same-project parent by code or title"
        disabled={disabled}
        className="w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
      />
    </>
  );
}

/** Chooses an optional same-project acyclic parent task, searching by ticket code or title. */
export function ParentTaskPicker({
  value,
  onChange,
  projectId,
  tasks,
  projects,
  excludeId,
  disabled,
}: ParentTaskPickerProps) {
  const [query, setQuery] = useState("");
  const coded = withTaskCodes(tasks, projects);
  const byId = new Map(coded.map((t) => [t.id, t]));
  const selected = value ? byId.get(value) : undefined;
  const q = query.trim().toLowerCase();
  const suggestions = filterParentSuggestions({
    coded,
    query: q,
    projectId,
    value,
    excludeId,
    descendants: collectDescendants(excludeId, tasks),
  });

  function pick(id: string) {
    onChange(id);
    setQuery("");
  }

  return (
    <div className="flex flex-col gap-2">
      {value && (
        <ChosenParentChip
          selected={selected}
          disabled={disabled}
          onClear={() => {
            onChange("");
          }}
        />
      )}
      <ParentSearchInput
        query={query}
        disabled={disabled}
        firstSuggestionId={suggestions[0]?.id}
        onQueryChange={setQuery}
        onPick={pick}
      />
      {suggestions.length > 0 && <ParentSuggestionsList suggestions={suggestions} onPick={pick} />}
      {q !== "" && suggestions.length === 0 && (
        <p className="m-0 text-xs text-ink-3">No matching same-project tasks</p>
      )}
    </div>
  );
}
