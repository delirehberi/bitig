import { useMemo, useState, type SyntheticEvent } from "react";
import { PROJECT_MEMORY_ALL_ROLES, type ProjectMemoryEntry, type Task } from "@bitig/core";
import { useRoleOptions } from "../../domain/task-roles";
import { useMemoryActions } from "./memory-actions";
import {
  collectMemoryTags,
  filterMemoryEntries,
  groupMemoryEntriesByKind,
  resolveSourceTask,
  type MemoryStatusFilter,
} from "./memory-draft";
import { useMemoryNotices, useMemorySearch, useProjectMemoryEntries } from "./memory-hooks";
import { ProjectMemoryContradictionDialog } from "./ProjectMemoryContradictionDialog";
import { ProjectMemoryEntryDialog } from "./ProjectMemoryEntryDialog";
import { ProjectMemoryEntryList } from "./ProjectMemoryEntryList";
import { MemorySearchForm, MemoryStatusTabs, MemoryTagFilter } from "./ProjectMemoryFilters";
import { MemoryEmptyState, MemoryPanelHeader, MemoryPanelStatus } from "./ProjectMemoryPanelMessages";

interface EntryDialogTarget {
  readonly editing: ProjectMemoryEntry | null;
}

interface ProjectMemoryPanelProps {
  readonly projectId: string;
  readonly projectKey?: string | undefined;
  readonly tasks?: readonly Task[];
  /** Editors and above can create, edit, verify, delete, and resolve contradictions; viewers see read-only. */
  readonly canEdit: boolean;
  readonly onNavigateTask?: (() => void) | undefined;
}

function useRoleLabelFormatter() {
  const roleOptions = useRoleOptions();
  const roleLabels = useMemo(
    () => new Map(roleOptions.map((option) => [option.templateId, option.name])),
    [roleOptions],
  );
  return (roleId: string | null): string | null => {
    if (!roleId) return null;
    if (roleId === PROJECT_MEMORY_ALL_ROLES) return "All roles";
    return roleLabels.get(roleId) ?? roleId;
  };
}

function usePanelState(projectId: string) {
  const notices = useMemoryNotices();
  const data = useProjectMemoryEntries(projectId);
  const search = useMemorySearch(projectId, {
    onError: notices.setActionError,
    onTaskCodes: (codes) => {
      data.setTaskCodes((prev) => ({ ...prev, ...codes }));
    },
  });
  const actions = useMemoryActions({ projectId, setEntries: data.setEntries, setResults: search.setResults, notices });
  const [statusFilter, setStatusFilter] = useState<MemoryStatusFilter>("all");
  const [tagFilter, setTagFilter] = useState("");
  const [entryDialog, setEntryDialog] = useState<EntryDialogTarget | null>(null);
  const [contradictionTarget, setContradictionTarget] = useState<ProjectMemoryEntry | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const hasQuery = search.activeQuery.length > 0;
  const visibleEntries = filterMemoryEntries((hasQuery ? search.results : data.entries) ?? [], {
    statusFilter,
    tagFilter,
  });
  return {
    notices,
    data,
    search,
    actions,
    statusFilter,
    setStatusFilter,
    tagFilter,
    setTagFilter,
    entryDialog,
    setEntryDialog,
    contradictionTarget,
    setContradictionTarget,
    confirmDeleteId,
    setConfirmDeleteId,
    visibleEntries,
    hasFilters: statusFilter !== "all" || tagFilter.length > 0 || hasQuery,
  };
}

type PanelState = ReturnType<typeof usePanelState>;

function PanelFilters({ state }: { readonly state: PanelState }) {
  const { notices, data, search } = state;
  const allTags = collectMemoryTags(data.entries ?? []);

  function handleSearchSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    notices.clearNotices();
    search.run(search.input);
  }

  function clearFilters(): void {
    state.setStatusFilter("all");
    state.setTagFilter("");
    search.clear();
  }

  return (
    <>
      <MemorySearchForm search={search} onSubmit={handleSearchSubmit} />
      <MemoryStatusTabs
        entries={data.entries ?? []}
        statusFilter={state.statusFilter}
        onSelect={state.setStatusFilter}
      />
      {allTags.length > 0 && (
        <MemoryTagFilter
          allTags={allTags}
          tagFilter={state.tagFilter}
          onSelect={state.setTagFilter}
          onClear={state.hasFilters ? clearFilters : undefined}
        />
      )}
    </>
  );
}

function cardHandlers(state: PanelState, { canEdit, onNavigateTask }: ProjectMemoryPanelProps) {
  const { notices, actions } = state;
  return {
    canEdit,
    onNavigateTask,
    activeTagFilter: state.tagFilter,
    onTagClick: state.setTagFilter,
    onEdit: (target: ProjectMemoryEntry) => {
      notices.clearNotices();
      state.setConfirmDeleteId(null);
      state.setEntryDialog({ editing: target });
    },
    onVerify: actions.verify,
    onRequestDelete: (target: ProjectMemoryEntry) => {
      notices.clearNotices();
      state.setConfirmDeleteId(target.id);
    },
    onCancelDelete: () => {
      state.setConfirmDeleteId(null);
    },
    onConfirmDelete: (target: ProjectMemoryEntry) => {
      actions.remove(target, () => {
        state.setConfirmDeleteId(null);
      });
    },
    onOpenContradiction: (target: ProjectMemoryEntry) => {
      notices.clearNotices();
      state.setContradictionTarget(target);
    },
  };
}

interface PanelSectionProps {
  readonly state: PanelState;
  readonly props: ProjectMemoryPanelProps;
  readonly formatRoleLabel: (roleId: string | null) => string | null;
}

function PanelEntries({ state, props, formatRoleLabel }: PanelSectionProps) {
  const { data, search, visibleEntries } = state;
  if (search.isSearching) return null;
  return (
    <>
      {data.entries !== null && visibleEntries.length === 0 && <MemoryEmptyState hasFilters={state.hasFilters} />}
      <ProjectMemoryEntryList
        groups={groupMemoryEntriesByKind(visibleEntries)}
        busyEntryId={state.actions.busyEntryId}
        confirmDeleteId={state.confirmDeleteId}
        taskCodes={data.taskCodes}
        tasks={props.tasks ?? []}
        projectKey={props.projectKey}
        formatRoleLabel={formatRoleLabel}
        card={cardHandlers(state, props)}
      />
    </>
  );
}

function PanelDialogs({ state, props, formatRoleLabel }: PanelSectionProps) {
  const { entryDialog, contradictionTarget, actions } = state;
  const contradiction = contradictionTarget?.contradiction;
  return (
    <>
      {entryDialog && (
        <ProjectMemoryEntryDialog
          editing={entryDialog.editing}
          onClose={() => {
            state.setEntryDialog(null);
          }}
          onSave={async (draft) => {
            await actions.save(entryDialog.editing, draft);
            state.setEntryDialog(null);
          }}
        />
      )}
      {contradictionTarget && contradiction && (
        <ProjectMemoryContradictionDialog
          entry={contradictionTarget}
          sourceTaskLabel={
            resolveSourceTask(contradiction.sourceTaskId, state.data.taskCodes, props.tasks ?? [], props.projectKey)
              ?.label
          }
          sourceRoleLabel={formatRoleLabel(contradiction.sourceRoleId)}
          onClose={() => {
            state.setContradictionTarget(null);
          }}
          onResolve={async (input) => {
            await actions.resolve(contradictionTarget, input);
            state.setContradictionTarget(null);
          }}
        />
      )}
    </>
  );
}

export function ProjectMemoryPanel(props: ProjectMemoryPanelProps) {
  const formatRoleLabel = useRoleLabelFormatter();
  const state = usePanelState(props.projectId);
  const { notices, data, search } = state;
  const openNewEntry = (): void => {
    notices.clearNotices();
    state.setEntryDialog({ editing: null });
  };

  return (
    <section aria-labelledby="project-memory-title" className="mb-5 flex flex-col gap-3">
      <MemoryPanelHeader onCreate={props.canEdit && data.entries !== null ? openNewEntry : undefined} />
      <PanelFilters state={state} />
      <MemoryPanelStatus
        shownQuery={search.isSearching ? "" : search.activeQuery}
        resultCount={state.visibleEntries.length}
        notice={notices.notice}
        error={data.loadError ?? notices.actionError}
      />
      {data.entries === null && !data.loadError && <p className="m-0 text-xs text-ink-3">Loading project memory...</p>}
      <PanelEntries state={state} props={props} formatRoleLabel={formatRoleLabel} />
      <PanelDialogs state={state} props={props} formatRoleLabel={formatRoleLabel} />
    </section>
  );
}
