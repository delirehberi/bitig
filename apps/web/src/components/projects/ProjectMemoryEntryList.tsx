import type { ProjectMemoryEntry, Task } from "@bitig/core";
import { resolveSourceTask, type groupMemoryEntriesByKind } from "./memory-draft";
import { ProjectMemoryEntryCard, type ProjectMemoryEntryCardProps } from "./ProjectMemoryEntryCard";

type CardHandlers = Pick<
  ProjectMemoryEntryCardProps,
  | "canEdit"
  | "activeTagFilter"
  | "onTagClick"
  | "onEdit"
  | "onVerify"
  | "onRequestDelete"
  | "onCancelDelete"
  | "onConfirmDelete"
  | "onOpenContradiction"
  | "onNavigateTask"
>;

export interface ProjectMemoryEntryListProps {
  readonly groups: ReturnType<typeof groupMemoryEntriesByKind>;
  readonly busyEntryId: string | null;
  readonly confirmDeleteId: string | null;
  readonly taskCodes: Record<string, string>;
  readonly tasks: readonly Task[];
  readonly projectKey: string | undefined;
  readonly formatRoleLabel: (roleId: string | null) => string | null;
  readonly card: CardHandlers;
}

function EntryItem({
  entry,
  list,
}: {
  readonly entry: ProjectMemoryEntry;
  readonly list: ProjectMemoryEntryListProps;
}) {
  return (
    <ProjectMemoryEntryCard
      {...list.card}
      entry={entry}
      isBusy={list.busyEntryId === entry.id}
      isConfirmingDelete={list.confirmDeleteId === entry.id}
      sourceTask={resolveSourceTask(entry.sourceTaskId, list.taskCodes, list.tasks, list.projectKey)}
      sourceRoleLabel={list.formatRoleLabel(entry.sourceRoleId)}
      roleScopeLabel={list.formatRoleLabel(entry.roleScope) ?? entry.roleScope}
    />
  );
}

/** The entries grouped by kind. */
export function ProjectMemoryEntryList(list: ProjectMemoryEntryListProps) {
  return list.groups.map((group) => (
    <section key={group.kind} aria-labelledby={`memory-kind-${group.kind}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between border-b border-rule pb-1">
        <h4 id={`memory-kind-${group.kind}`} className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          {group.label}
        </h4>
        <span className="font-mono text-2xs text-ink-3">{group.entries.length}</span>
      </div>
      {group.entries.map((entry) => (
        <EntryItem key={entry.id} entry={entry} list={list} />
      ))}
    </section>
  ));
}
