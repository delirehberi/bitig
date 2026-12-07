import type { Task, TaskStatus } from "@bitig/core";
import type { DropTarget } from "./board-helpers";
import { ActiveStatusColumn } from "./ActiveStatusColumn";
import { BoardDraggableCard, type BoardCardContext } from "./BoardDraggableCard";

function ActiveColumnCard(props: {
  readonly task: Task;
  readonly indicatorBefore: boolean;
  readonly colTasks: readonly Task[];
  readonly cardContext: BoardCardContext;
  readonly onReorderInColumn: (task: Task, index: number) => void;
}) {
  const { task, colTasks, cardContext, indicatorBefore, onReorderInColumn } = props;
  return (
    <BoardDraggableCard
      task={task}
      ctx={cardContext}
      includeRunState
      indicatorBefore={indicatorBefore}
      onReorder={(dir) => {
        const index = colTasks.indexOf(task) + dir;
        if (index >= 0 && index < colTasks.length) onReorderInColumn(task, index);
      }}
    />
  );
}

export function ActiveBoardColumnItem(props: {
  readonly status: TaskStatus;
  readonly colTasks: readonly Task[];
  readonly tasks: readonly Task[];
  readonly archivedCount: number;
  readonly showArchived: boolean;
  readonly onToggleArchived: () => void;
  readonly draggedId: string | null;
  readonly dropTarget: DropTarget | null;
  readonly onSetDropTarget: (target: DropTarget | null) => void;
  readonly onMoveToStatus: (task: Task, status: TaskStatus, index: number) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onEndDrag: () => void;
  readonly cardContext: BoardCardContext;
  readonly onReorderInColumn: (task: Task, index: number) => void;
}) {
  return (
    <ActiveStatusColumn
      status={props.status}
      colTasks={props.colTasks}
      allVisibleTasks={props.tasks}
      archivedCount={props.archivedCount}
      showArchived={props.showArchived}
      onToggleArchived={props.onToggleArchived}
      draggedId={props.draggedId}
      dropTarget={props.dropTarget}
      onSetDropTarget={props.onSetDropTarget}
      onMoveToStatus={props.onMoveToStatus}
      onArchiveAllDone={() => {
        for (const t of props.colTasks) props.onStatusChange(t, "archived");
      }}
      onDropToArchived={() => {
        const task = props.tasks.find((t) => t.id === props.draggedId);
        if (task) props.onMoveToStatus(task, "archived", props.archivedCount);
        props.onEndDrag();
      }}
      onEndDrag={props.onEndDrag}
      renderCard={(task, indicatorBefore) => (
        <ActiveColumnCard
          key={task.id}
          task={task}
          indicatorBefore={indicatorBefore}
          colTasks={props.colTasks}
          cardContext={props.cardContext}
          onReorderInColumn={props.onReorderInColumn}
        />
      )}
    />
  );
}
