import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { Plus, Search, X } from "lucide-react";
import {
  PROJECT_MEMORY_ALL_ROLES,
  type ProjectMemoryEntry,
  type ResolveProjectMemoryContradictionInput,
  type Task,
} from "@bitig/core";
import { useRoleOptions } from "../../domain/task-roles";
import {
  createProjectMemory,
  deleteProjectMemory,
  listProjectMemory,
  resolveProjectMemoryContradiction,
  searchProjectMemory,
  updateProjectMemory,
  verifyProjectMemory,
} from "../../services/project-memory";
import {
  collectMemoryTags,
  draftToCreateInput,
  draftToUpdatePatch,
  filterMemoryEntries,
  groupMemoryEntriesByKind,
  resolveSourceTask,
  type MemoryEntryDraft,
  type MemoryStatusFilter,
} from "./memory-draft";
import { ProjectMemoryContradictionDialog } from "./ProjectMemoryContradictionDialog";
import { ProjectMemoryEntryCard } from "./ProjectMemoryEntryCard";
import { ProjectMemoryEntryDialog } from "./ProjectMemoryEntryDialog";

const ICON_SIZE = 12;
const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";
const LOAD_ERROR = "Could not load project memory.";

interface EntryDialogTarget {
  readonly editing: ProjectMemoryEntry | null;
}

export interface ProjectMemoryPanelProps {
  readonly projectId: string;
  readonly projectKey?: string | undefined;
  readonly tasks?: readonly Task[];
  /** Editors and above can create, edit, verify, delete, and resolve contradictions; viewers see read-only. */
  readonly canEdit: boolean;
  readonly onNavigateTask?: (() => void) | undefined;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.length > 0 ? err.message : fallback;
}

function upsertEntryInList(
  list: readonly ProjectMemoryEntry[] | null,
  updated: ProjectMemoryEntry,
  superseded?: ProjectMemoryEntry | null,
): ProjectMemoryEntry[] | null {
  if (list === null) return null;
  let next = list.map((item) => {
    if (superseded?.id === item.id) return superseded;
    if (item.id === updated.id) return updated;
    return item;
  });
  if (!next.some((item) => item.id === updated.id)) {
    next = [updated, ...next];
  }
  return next;
}

export function ProjectMemoryPanel({
  projectId,
  projectKey,
  tasks = [],
  canEdit,
  onNavigateTask,
}: ProjectMemoryPanelProps) {
  const roleOptions = useRoleOptions();
  const [entries, setEntries] = useState<ProjectMemoryEntry[] | null>(null);
  const [taskCodes, setTaskCodes] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [searchEntries, setSearchEntries] = useState<ProjectMemoryEntry[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [statusFilter, setStatusFilter] = useState<MemoryStatusFilter>("all");
  const [tagFilter, setTagFilter] = useState("");

  const [entryDialog, setEntryDialog] = useState<EntryDialogTarget | null>(null);
  const [contradictionTarget, setContradictionTarget] = useState<ProjectMemoryEntry | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listProjectMemory(projectId, {}, controller.signal)
      .then((loaded) => {
        setEntries(loaded.entries);
        setTaskCodes(loaded.taskCodes);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(err, LOAD_ERROR));
      });
    return () => {
      controller.abort();
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, [projectId]);

  const roleLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of roleOptions) {
      map.set(option.templateId, option.name);
    }
    return map;
  }, [roleOptions]);

  function formatRoleLabel(roleId: string | null): string | null {
    if (!roleId) return null;
    if (roleId === PROJECT_MEMORY_ALL_ROLES) return "All roles";
    return roleLabels.get(roleId) ?? roleId;
  }

  const baseEntries = useMemo(
    () => (activeQuery.trim().length > 0 ? (searchEntries ?? []) : (entries ?? [])),
    [activeQuery, searchEntries, entries],
  );
  const allTags = useMemo(() => collectMemoryTags(entries ?? []), [entries]);
  const visibleEntries = useMemo(
    () => filterMemoryEntries(baseEntries, { statusFilter, tagFilter }),
    [baseEntries, statusFilter, tagFilter],
  );
  const groupedEntries = useMemo(() => groupMemoryEntriesByKind(visibleEntries), [visibleEntries]);

  const counts = useMemo(() => {
    const list = entries ?? [];
    return {
      total: list.length,
      active: list.filter((item) => item.status === "active").length,
      needsVerify: list.filter((item) => item.status === "needs_verify").length,
      superseded: list.filter((item) => item.status === "superseded").length,
      contradictions: list.filter((item) => Boolean(item.contradiction)).length,
    };
  }, [entries]);

  function runSearch(query: string): void {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    const trimmed = query.trim();
    setActiveQuery(trimmed);
    if (trimmed.length === 0) {
      setSearchEntries(null);
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);
    setActionError(null);
    searchProjectMemory(projectId, { q: trimmed }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setSearchEntries(result.entries);
        if (Object.keys(result.taskCodes).length > 0) {
          setTaskCodes((prev) => ({ ...prev, ...result.taskCodes }));
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setActionError(errorMessage(err, "Could not search project memory."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsSearching(false);
      });
  }

  function handleSearchSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    setNotice(null);
    setActionError(null);
    runSearch(searchInput);
  }

  function clearSearch(): void {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setSearchInput("");
    setActiveQuery("");
    setSearchEntries(null);
    setIsSearching(false);
  }

  async function saveDraft(draft: MemoryEntryDraft): Promise<void> {
    const editing = entryDialog?.editing ?? null;
    if (editing) {
      const updated = await updateProjectMemory(projectId, editing.id, draftToUpdatePatch(draft));
      setEntries((prev) => upsertEntryInList(prev, updated));
      setSearchEntries((prev) => upsertEntryInList(prev, updated));
      setNotice("Entry saved and marked authoritative.");
    } else {
      const created = await createProjectMemory(projectId, draftToCreateInput(draft));
      setEntries((prev) => [created, ...(prev ?? [])]);
      if (activeQuery.trim().length > 0) {
        setSearchEntries((prev) => (prev ? [created, ...prev] : prev));
      }
      setNotice("Memory entry created and marked authoritative.");
    }
    setEntryDialog(null);
  }

  async function runEntryAction(entry: ProjectMemoryEntry, action: () => Promise<void>): Promise<void> {
    setNotice(null);
    setActionError(null);
    setBusyEntryId(entry.id);
    try {
      await action();
    } catch (err) {
      setActionError(errorMessage(err, "Could not update memory entry."));
    } finally {
      setBusyEntryId(null);
    }
  }

  function handleVerify(entry: ProjectMemoryEntry): void {
    void runEntryAction(entry, async () => {
      const verified = await verifyProjectMemory(projectId, entry.id);
      setEntries((prev) => upsertEntryInList(prev, verified));
      setSearchEntries((prev) => upsertEntryInList(prev, verified));
      setNotice(`Marked "${verified.title}" verified.`);
    });
  }

  function handleConfirmDelete(entry: ProjectMemoryEntry): void {
    void runEntryAction(entry, async () => {
      await deleteProjectMemory(projectId, entry.id);
      setEntries((prev) => prev?.filter((item) => item.id !== entry.id) ?? prev);
      setSearchEntries((prev) => prev?.filter((item) => item.id !== entry.id) ?? prev);
      setConfirmDeleteId(null);
      setNotice(`Deleted "${entry.title}".`);
    });
  }

  async function handleResolveContradiction(input: ResolveProjectMemoryContradictionInput): Promise<void> {
    const target = contradictionTarget;
    if (!target) return;
    const result = await resolveProjectMemoryContradiction(projectId, target.id, input);
    setEntries((prev) => upsertEntryInList(prev, result.entry, result.superseded));
    setSearchEntries((prev) => upsertEntryInList(prev, result.entry, result.superseded));
    setContradictionTarget(null);
    setNotice("Contradiction resolved and marked authoritative.");
  }

  const hasFilters = statusFilter !== "all" || tagFilter.length > 0 || activeQuery.trim().length > 0;

  const statusTabs: readonly { readonly id: MemoryStatusFilter; readonly label: string; readonly count: number }[] = [
    { id: "all", label: "All", count: counts.total },
    { id: "active", label: "Active", count: counts.active },
    { id: "needs_verify", label: "Needs verify", count: counts.needsVerify },
    { id: "contradictions", label: "Contradictions", count: counts.contradictions },
    { id: "superseded", label: "Superseded", count: counts.superseded },
  ];

  return (
    <section aria-labelledby="project-memory-title" className="mb-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="project-memory-title" className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
            Project memory
          </h3>
          <p className="m-0 mt-0.5 text-2xs text-ink-3">
            Shared conventions, architecture, decisions, and gotchas for agents and teammates.
          </p>
        </div>
        {canEdit && entries !== null && (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setActionError(null);
              setEntryDialog({ editing: null });
            }}
            className={ACTION_CLASS}
          >
            <Plus size={ICON_SIZE} aria-hidden="true" />
            New entry
          </button>
        )}
      </div>

      <form className="flex items-center gap-1.5" onSubmit={handleSearchSubmit} role="search" aria-label="Search project memory">
        <div className="relative flex-1">
          <Search
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3"
          />
          <input
            type="search"
            aria-label="Search memory entries"
            value={searchInput}
            placeholder="Search memory by keyword or meaning..."
            onChange={(e) => {
              const value = e.target.value;
              setSearchInput(value);
              if (value.trim().length === 0 && activeQuery.length > 0) {
                searchAbortRef.current?.abort();
                searchAbortRef.current = null;
                setActiveQuery("");
                setSearchEntries(null);
                setIsSearching(false);
              }
            }}
            className="w-full rounded-md border border-rule bg-paper py-1.5 pr-7 pl-8 text-xs text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          />
          {searchInput.length > 0 && (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="Clear memory search"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-ink-3 hover:text-ink"
            >
              <X size={12} />
            </button>
          )}
        </div>
        <button type="submit" disabled={isSearching} className={ACTION_CLASS}>
          {isSearching ? "Searching..." : "Search"}
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
        {statusTabs.map((tab) => {
          const selected = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setStatusFilter(tab.id);
              }}
              className={`inline-flex items-center gap-1 rounded-pill border px-2.5 py-0.5 text-2xs font-semibold transition-colors ${
                selected
                  ? "border-accent bg-accent-soft text-accent-ink"
                  : tab.id === "contradictions" && tab.count > 0
                    ? "border-danger/40 bg-danger-soft text-danger hover:opacity-90"
                    : "border-rule bg-paper text-ink-2 hover:text-ink"
              }`}
            >
              {tab.label}{" "}
              <span className="font-mono text-2xs opacity-80">{tab.count}</span>
            </button>
          );
        })}
      </div>

      {allTags.length > 0 && (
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
                  setTagFilter(selected ? "" : tag);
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
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setTagFilter("");
                clearSearch();
              }}
              className="ml-1 text-2xs font-semibold text-accent-ink underline hover:opacity-80"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {activeQuery.trim().length > 0 && !isSearching && (
        <p className="m-0 text-2xs text-ink-3">
          Showing {visibleEntries.length} {visibleEntries.length === 1 ? "result" : "results"} for &ldquo;{activeQuery}&rdquo;.
        </p>
      )}

      {notice && (
        <p role="status" className="m-0 text-2xs font-medium text-ok">
          {notice}
        </p>
      )}
      {(loadError ?? actionError) && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {loadError ?? actionError}
        </p>
      )}

      {entries === null && !loadError && <p className="m-0 text-xs text-ink-3">Loading project memory...</p>}
      {entries !== null && !isSearching && visibleEntries.length === 0 && (
        <p className="m-0 rounded-md border border-dashed border-rule bg-paper-2 p-4 text-center text-xs text-ink-3">
          {hasFilters
            ? "No memory entries match the current search or filters."
            : "No project memory entries yet. Add conventions, decisions, or gotchas so agents stop re-reading the codebase."}
        </p>
      )}

      {!isSearching &&
        groupedEntries.map((group) => (
          <section
            key={group.kind}
            aria-labelledby={`memory-kind-${group.kind}`}
            className="flex flex-col gap-2"
          >
            <div className="flex items-center justify-between border-b border-rule pb-1">
              <h4
                id={`memory-kind-${group.kind}`}
                className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3"
              >
                {group.label}
              </h4>
              <span className="font-mono text-2xs text-ink-3">{group.entries.length}</span>
            </div>
            {group.entries.map((entry) => (
              <ProjectMemoryEntryCard
                key={entry.id}
                entry={entry}
                canEdit={canEdit}
                isBusy={busyEntryId === entry.id}
                isConfirmingDelete={confirmDeleteId === entry.id}
                sourceTask={resolveSourceTask(entry.sourceTaskId, taskCodes, tasks, projectKey)}
                sourceRoleLabel={formatRoleLabel(entry.sourceRoleId)}
                roleScopeLabel={formatRoleLabel(entry.roleScope) ?? entry.roleScope}
                activeTagFilter={tagFilter}
                onTagClick={(tag) => {
                  setTagFilter(tag);
                }}
                onEdit={(target) => {
                  setNotice(null);
                  setActionError(null);
                  setConfirmDeleteId(null);
                  setEntryDialog({ editing: target });
                }}
                onVerify={handleVerify}
                onRequestDelete={(target) => {
                  setNotice(null);
                  setActionError(null);
                  setConfirmDeleteId(target.id);
                }}
                onCancelDelete={() => {
                  setConfirmDeleteId(null);
                }}
                onConfirmDelete={handleConfirmDelete}
                onOpenContradiction={(target) => {
                  setNotice(null);
                  setActionError(null);
                  setContradictionTarget(target);
                }}
                onNavigateTask={onNavigateTask}
              />
            ))}
          </section>
        ))}

      {entryDialog && (
        <ProjectMemoryEntryDialog
          editing={entryDialog.editing}
          onClose={() => {
            setEntryDialog(null);
          }}
          onSave={saveDraft}
        />
      )}

      {contradictionTarget?.contradiction && (
        <ProjectMemoryContradictionDialog
          entry={contradictionTarget}
          sourceTaskLabel={
            resolveSourceTask(
              contradictionTarget.contradiction.sourceTaskId,
              taskCodes,
              tasks,
              projectKey,
            )?.label
          }
          sourceRoleLabel={formatRoleLabel(contradictionTarget.contradiction.sourceRoleId)}
          onClose={() => {
            setContradictionTarget(null);
          }}
          onResolve={handleResolveContradiction}
        />
      )}
    </section>
  );
}
