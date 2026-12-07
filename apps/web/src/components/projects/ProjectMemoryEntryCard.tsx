import type { ProjectMemoryEntry } from "@bitig/core";
import type { ResolvedSourceTask } from "./memory-draft";
import { EntryActions, EntryContradiction, EntryDeleteConfirmation } from "./ProjectMemoryEntryActions";
import { EntryAnchors, EntryHeading, EntryProvenance, EntryTags } from "./ProjectMemoryEntryDetails";

export interface ProjectMemoryEntryCardProps {
  readonly entry: ProjectMemoryEntry;
  readonly canEdit: boolean;
  readonly isBusy: boolean;
  readonly isConfirmingDelete: boolean;
  readonly sourceTask: ResolvedSourceTask | null;
  readonly sourceRoleLabel: string | null;
  readonly roleScopeLabel: string;
  readonly activeTagFilter: string;
  readonly onTagClick: (tag: string) => void;
  readonly onEdit: (entry: ProjectMemoryEntry) => void;
  readonly onVerify: (entry: ProjectMemoryEntry) => void;
  readonly onRequestDelete: (entry: ProjectMemoryEntry) => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: (entry: ProjectMemoryEntry) => void;
  readonly onOpenContradiction: (entry: ProjectMemoryEntry) => void;
  readonly onNavigateTask?: (() => void) | undefined;
}

function cardClass(entry: ProjectMemoryEntry): string {
  if (entry.contradiction) return "border-danger/40 bg-paper-2";
  return entry.status === "superseded" ? "border-rule bg-paper-2/60 opacity-80" : "border-rule bg-paper-2";
}

export function ProjectMemoryEntryCard(props: ProjectMemoryEntryCardProps) {
  const { entry } = props;
  return (
    <article className={`flex flex-col gap-2 rounded-md border p-3 ${cardClass(entry)}`}>
      <EntryHeading {...props} />
      <p className="m-0 whitespace-pre-wrap text-xs leading-relaxed text-ink-2">{entry.body}</p>
      {entry.tags.length > 0 && <EntryTags {...props} />}
      {entry.anchors.length > 0 && <EntryAnchors entry={entry} />}
      <EntryProvenance {...props} />
      <EntryContradiction {...props} />
      {props.canEdit && <EntryActions {...props} />}
      {props.isConfirmingDelete && <EntryDeleteConfirmation {...props} />}
    </article>
  );
}
