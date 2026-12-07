import type { DragEvent, ReactNode } from "react";
import { Archive, Inbox, X } from "lucide-react";
import type { Task } from "@bitig/core";
import {
  ARCHIVE_ICON_SIZE,
  BACKLOG_COLUMN,
  COLUMN_CONFIG,
  computeColumnDropIndex,
  type DropTarget,
} from "./board-helpers";

export function DropIndicator() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 -top-2 h-0.5 rounded-pill bg-accent"
    />
  );
}

interface BacklogSectionProps {
  readonly backlogTasks: readonly Task[];
  readonly allVisibleTasks: readonly Task[];
  readonly draggedId: string | null;
  readonly dropTarget: DropTarget | null;
  readonly onSetDropTarget: (target: DropTarget | null) => void;
  readonly onReorderBacklog: (task: Task, index: number) => void;
  readonly onEndDrag: () => void;
  readonly renderCard: (task: Task) => ReactNode;
}

function handleBacklogDragOver(event: DragEvent<HTMLDivElement>, props: BacklogSectionProps): void {
  if (!props.draggedId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  props.onSetDropTarget({
    status: BACKLOG_COLUMN,
    index: computeColumnDropIndex(event, props.draggedId, props.backlogTasks),
  });
}

export function BacklogSection(props: BacklogSectionProps) {
  const isTarget = props.dropTarget?.status === BACKLOG_COLUMN;

  return (
    <div
      data-testid="column-backlog"
      onDragOver={(event) => {
        handleBacklogDragOver(event, props);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) props.onSetDropTarget(null);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const task = props.allVisibleTasks.find((c) => c.id === props.draggedId);
        if (task) props.onReorderBacklog(task, computeColumnDropIndex(event, props.draggedId, props.backlogTasks));
        props.onEndDrag();
      }}
      className={`flex flex-col rounded-lg border bg-paper-2/60 p-4 transition-colors ${
        isTarget ? "border-accent/50" : "border-rule"
      }`}
    >
      <div className="mb-3 flex items-center gap-2">
        <Inbox size={ARCHIVE_ICON_SIZE} className="text-ink-3" aria-hidden="true" />
        <h3 className="m-0 font-display text-sm font-bold text-ink">Backlog</h3>
        <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
          {props.backlogTasks.length}
        </span>
      </div>
      {props.backlogTasks.length === 0 ? (
        <div className="flex min-h-[120px] items-center justify-center rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
          No tasks awaiting approval
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {props.backlogTasks.map((task) => props.renderCard(task))}
        </div>
      )}
    </div>
  );
}

interface ArchiveToggleButtonProps {
  readonly archivedCount: number;
  readonly showArchived: boolean;
  readonly draggedId: string | null;
  readonly isDropTarget: boolean;
  readonly onToggle: () => void;
  readonly onHighlightArchivedDrop: () => void;
  readonly onClearDropTarget: () => void;
  readonly onDropToArchived: () => void;
}

export function ArchiveToggleButton(props: ArchiveToggleButtonProps) {
  const buttonStyle = props.isDropTarget
    ? "border-accent bg-accent-soft text-accent-ink"
    : props.showArchived
      ? "border-rule-strong bg-paper-3 text-ink"
      : "border-rule bg-paper text-ink-3 hover:bg-paper-2 hover:text-ink";
  const countLabel = String(props.archivedCount);

  return (
    <button
      type="button"
      data-testid="toggle-archived-tasks"
      aria-label={`Archived tasks (${countLabel})`}
      aria-pressed={props.showArchived}
      title={props.showArchived ? "Hide archived tasks" : `Show archived tasks (${countLabel})`}
      onClick={props.onToggle}
      onDragOver={(e) => {
        if (!props.draggedId) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        props.onHighlightArchivedDrop();
      }}
      onDragLeave={(e) => {
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) props.onClearDropTarget();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onDropToArchived();
      }}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-semibold transition-colors focus-visible:outline-focus ${buttonStyle}`}
    >
      <Archive size={ARCHIVE_ICON_SIZE} aria-hidden="true" />
      {props.archivedCount > 0 && <span className="font-mono">{props.archivedCount}</span>}
    </button>
  );
}

interface ArchivedSectionProps {
  readonly archivedTasks: readonly Task[];
  readonly onClose: () => void;
  readonly renderCard: (task: Task) => ReactNode;
}

export function ArchivedSection({ archivedTasks, onClose, renderCard }: ArchivedSectionProps) {
  return (
    <div
      data-testid="column-archived"
      className="flex flex-col rounded-lg border border-rule bg-paper-2/60 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Archive size={ARCHIVE_ICON_SIZE} className="text-ink-3" aria-hidden="true" />
          <h3 className="m-0 font-display text-sm font-bold text-ink">{COLUMN_CONFIG.archived.label}</h3>
          <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
            {archivedTasks.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide archived tasks"
          className="rounded-md p-1 text-ink-3 transition-colors hover:bg-paper hover:text-ink focus-visible:outline-focus"
        >
          <X size={ARCHIVE_ICON_SIZE} aria-hidden="true" />
        </button>
      </div>

      {archivedTasks.length === 0 ? (
        <div className="flex items-center justify-center rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
          No archived tasks
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {archivedTasks.map((task) => renderCard(task))}
        </div>
      )}
    </div>
  );
}
