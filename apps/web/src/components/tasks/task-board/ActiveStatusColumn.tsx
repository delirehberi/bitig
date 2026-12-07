import type { DragEvent, ReactNode } from "react";
import type { Task, TaskStatus } from "@bitig/core";
import { COLUMN_CONFIG, computeColumnDropIndex, type DropTarget } from "./board-helpers";
import { ArchiveToggleButton, DropIndicator } from "./BoardSections";

interface ActiveStatusColumnProps {
  readonly status: TaskStatus;
  readonly colTasks: readonly Task[];
  readonly allVisibleTasks: readonly Task[];
  readonly archivedCount: number;
  readonly showArchived: boolean;
  readonly onToggleArchived: () => void;
  readonly draggedId: string | null;
  readonly dropTarget: DropTarget | null;
  readonly onSetDropTarget: (target: DropTarget | null) => void;
  readonly onMoveToStatus: (task: Task, status: TaskStatus, index: number) => void;
  readonly onArchiveAllDone: () => void;
  readonly onDropToArchived: () => void;
  readonly onEndDrag: () => void;
  readonly renderCard: (task: Task, indicatorBefore: boolean) => ReactNode;
}

function ColumnHeaderRow(props: ActiveStatusColumnProps) {
  const { status, colTasks, archivedCount, showArchived, draggedId, dropTarget, onSetDropTarget } = props;
  const config = COLUMN_CONFIG[status];
  const isArchivedDropTarget = dropTarget?.status === "archived";

  return (
    <div className="mb-3 flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={`size-2 rounded-full ${config.dotClass}`} />
        <h3 className="m-0 font-display text-sm font-bold text-ink">{config.label}</h3>
      </div>
      <div className="flex items-center gap-2">
        {status === "done" && colTasks.length > 0 && (
          <button
            type="button"
            onClick={props.onArchiveAllDone}
            className="rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
          >
            Archive all
          </button>
        )}
        <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
          {colTasks.length}
        </span>
        {status === "done" && (
          <ArchiveToggleButton
            archivedCount={archivedCount}
            showArchived={showArchived}
            draggedId={draggedId}
            isDropTarget={isArchivedDropTarget}
            onToggle={props.onToggleArchived}
            onHighlightArchivedDrop={() => {
              if (!isArchivedDropTarget) onSetDropTarget({ status: "archived", index: archivedCount });
            }}
            onClearDropTarget={() => {
              onSetDropTarget(null);
            }}
            onDropToArchived={props.onDropToArchived}
          />
        )}
      </div>
    </div>
  );
}

function ColumnCardsBody(props: {
  readonly colTasks: readonly Task[];
  readonly visible: readonly Task[];
  readonly indicatorAt: number | null;
  readonly renderCard: (task: Task, indicatorBefore: boolean) => ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 min-h-[120px]">
      {props.colTasks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
          {props.indicatorAt !== null ? "Drop here" : "No tasks"}
        </div>
      ) : (
        props.colTasks.map((task) =>
          props.renderCard(task, props.indicatorAt !== null && props.visible.indexOf(task) === props.indicatorAt),
        )
      )}
      {props.indicatorAt !== null &&
        props.indicatorAt === props.visible.length &&
        props.visible.length > 0 && (
          <div className="relative">
            <DropIndicator />
          </div>
        )}
    </div>
  );
}

function handleColumnDragOver(e: DragEvent<HTMLDivElement>, props: ActiveStatusColumnProps): void {
  if (!props.draggedId) return;
  const draggedTask = props.allVisibleTasks.find((t) => t.id === props.draggedId);
  if (draggedTask?.pendingApproval === true && props.status !== "todo") return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const index = computeColumnDropIndex(e, props.draggedId, props.colTasks);
  if (props.dropTarget?.status !== props.status || props.dropTarget.index !== index) {
    props.onSetDropTarget({ status: props.status, index });
  }
}

export function ActiveStatusColumn(props: ActiveStatusColumnProps) {
  const { status, colTasks, draggedId, dropTarget, onSetDropTarget } = props;
  const visible = colTasks.filter((t) => t.id !== draggedId);
  const indicatorAt = dropTarget?.status === status ? dropTarget.index : null;

  return (
    <div
      data-testid={`column-${status}`}
      onDragOver={(e) => {
        handleColumnDragOver(e, props);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onSetDropTarget(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const task = props.allVisibleTasks.find((t) => t.id === draggedId);
        if (task) props.onMoveToStatus(task, status, computeColumnDropIndex(e, draggedId, colTasks));
        props.onEndDrag();
      }}
      className={`flex flex-col rounded-lg border bg-paper-2/60 p-4 transition-colors ${
        indicatorAt !== null ? "border-accent/50" : "border-rule"
      }`}
    >
      <ColumnHeaderRow {...props} />
      <ColumnCardsBody
        colTasks={colTasks}
        visible={visible}
        indicatorAt={indicatorAt}
        renderCard={props.renderCard}
      />
    </div>
  );
}
