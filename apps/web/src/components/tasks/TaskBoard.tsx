import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  TASK_STATUSES,
  buildUmbrellaIndex,
  type AgentRun,
  type AgentRunChild,
  type HierarchyMode,
  type Project,
  type T3ProjectActiveSession,
  type Task,
  type TaskStatus,
  type UmbrellaIndex,
} from "@bitig/core";
import {
  ACTIVE_STATUSES,
  computeBacklogMoves,
  computeStatusMoves,
  reservedOrdersForBacklog,
  reservedOrdersForStatus,
  type DropTarget,
  type TaskMove,
} from "./task-board/board-helpers";
import { ArchivedSection, BacklogSection } from "./task-board/BoardSections";
import { ActiveBoardColumnItem } from "./task-board/ActiveBoardColumnItem";
import { BoardDraggableCard, type BoardCardContext } from "./task-board/BoardDraggableCard";

export type { TaskMove };

interface TaskBoardProps {
  readonly tasks: Task[];
  readonly allTasks?: readonly Task[] | undefined;
  readonly projects: Project[];
  readonly agentRuns?: readonly AgentRun[] | undefined;
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly now?: Date | undefined;
  readonly umbrellaChildren?: readonly AgentRunChild[] | undefined;
  readonly umbrellaIndex?: UmbrellaIndex | undefined;
  readonly hierarchyMode?: HierarchyMode | undefined;
  readonly onView: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  /** Assigns or unassigns the task's role (#BIT-231). */
  readonly onRoleChange?: ((task: Task, roleId: string | null) => unknown) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onApprove?: ((task: Task) => void) | undefined;
  readonly onMove: (moves: readonly TaskMove[]) => void;
  readonly showProject?: boolean;
}

function useBoardIndexes(props: TaskBoardProps) {
  const sourceTasks = props.allTasks ?? props.tasks;
  const allTasksById = useMemo(() => new Map(sourceTasks.map((t) => [t.id, t])), [sourceTasks]);
  const projectsById = useMemo(() => new Map(props.projects.map((p) => [p.id, p])), [props.projects]);
  const visibleTaskIds = useMemo(() => new Set(props.tasks.map((t) => t.id)), [props.tasks]);
  const runsByTaskId = useMemo(() => new Map((props.agentRuns ?? []).map((r) => [r.taskId, r])), [props.agentRuns]);
  const resolvedUmbrellaIndex = useMemo(
    () =>
      props.umbrellaIndex ??
      buildUmbrellaIndex({
        tasks: sourceTasks,
        projects: props.projects,
        runs: props.agentRuns,
        runChildren: props.umbrellaChildren,
        ...(props.hierarchyMode ? { mode: props.hierarchyMode } : {}),
      }),
    [props.umbrellaIndex, sourceTasks, props.projects, props.agentRuns, props.umbrellaChildren, props.hierarchyMode],
  );

  return { sourceTasks, allTasksById, projectsById, visibleTaskIds, runsByTaskId, resolvedUmbrellaIndex };
}

function buildBoardCardContext(
  props: TaskBoardProps,
  idx: ReturnType<typeof useBoardIndexes>,
  drag: {
    readonly draggedId: string | null;
    readonly onStartDrag: (id: string) => void;
    readonly onEndDrag: () => void;
  },
): BoardCardContext {
  return {
    projects: props.projects,
    allTasksById: idx.allTasksById,
    projectsById: idx.projectsById,
    runsByTaskId: idx.runsByTaskId,
    resolvedUmbrellaIndex: idx.resolvedUmbrellaIndex,
    sessions: props.activeSessions ?? [],
    now: props.now,
    draggedId: drag.draggedId,
    onStartDrag: drag.onStartDrag,
    onEndDrag: drag.onEndDrag,
    actions: {
      showProject: props.showProject ?? true,
      onView: props.onView,
      onEdit: props.onEdit,
      onRoleChange: props.onRoleChange,
      onDelete: props.onDelete,
      onComplete: props.onComplete,
      onStatusChange: props.onStatusChange,
      onMoveToBacklog: props.onMoveToBacklog,
      onApprove: props.onApprove,
    },
  };
}

function useBoardState(props: TaskBoardProps, idx: ReturnType<typeof useBoardIndexes>) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const columns = new Map(
    TASK_STATUSES.map((s) => [s, props.tasks.filter((t) => t.pendingApproval !== true && t.status === s)]),
  );
  const backlogTasks = props.tasks.filter((task) => task.pendingApproval === true);
  const archivedTasks = columns.get("archived") ?? [];

  function move(task: Task, status: TaskStatus, index: number) {
    const reserved = reservedOrdersForStatus(idx.sourceTasks, idx.visibleTaskIds, status);
    const moves = computeStatusMoves({ column: columns.get(status) ?? [], task, status, index, reserved });
    if (moves.length > 0) props.onMove(moves);
  }

  function reorderBacklog(task: Task, index: number) {
    const reserved = reservedOrdersForBacklog(idx.sourceTasks, idx.visibleTaskIds);
    const moves = computeBacklogMoves(backlogTasks, task, index, reserved);
    if (moves.length > 0) props.onMove(moves);
  }

  function endDrag() {
    setDraggedId(null);
    setDropTarget(null);
  }

  return {
    draggedId,
    setDraggedId,
    dropTarget,
    setDropTarget,
    showArchived,
    setShowArchived,
    columns,
    backlogTasks,
    archivedTasks,
    move,
    reorderBacklog,
    endDrag,
  };
}

type BoardState = ReturnType<typeof useBoardState>;

interface BoardSectionsProps {
  readonly tasks: readonly Task[];
  readonly board: BoardState;
  readonly cardContext: BoardCardContext;
  readonly refocusId: RefObject<string | null>;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
}

function BacklogBoardSection({ tasks, board, cardContext, refocusId }: BoardSectionsProps) {
  return (
    <BacklogSection
      backlogTasks={board.backlogTasks}
      allVisibleTasks={tasks}
      draggedId={board.draggedId}
      dropTarget={board.dropTarget}
      onSetDropTarget={board.setDropTarget}
      onReorderBacklog={board.reorderBacklog}
      onEndDrag={board.endDrag}
      renderCard={(task) => (
        <BoardDraggableCard
          key={task.id}
          task={task}
          ctx={cardContext}
          includeRunState
          onReorder={(dir) => {
            const index = board.backlogTasks.indexOf(task) + dir;
            if (index < 0 || index >= board.backlogTasks.length) return;
            refocusId.current = task.id;
            board.reorderBacklog(task, index);
          }}
        />
      )}
    />
  );
}

function ActiveColumnsGrid({ tasks, board, cardContext, refocusId, onStatusChange }: BoardSectionsProps) {
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
      {ACTIVE_STATUSES.map((status) => (
        <ActiveBoardColumnItem
          key={status}
          status={status}
          colTasks={board.columns.get(status) ?? []}
          tasks={tasks}
          archivedCount={board.archivedTasks.length}
          showArchived={board.showArchived}
          onToggleArchived={() => {
            board.setShowArchived((prev) => !prev);
          }}
          draggedId={board.draggedId}
          dropTarget={board.dropTarget}
          onSetDropTarget={board.setDropTarget}
          onMoveToStatus={board.move}
          onStatusChange={onStatusChange}
          onEndDrag={board.endDrag}
          cardContext={cardContext}
          onReorderInColumn={(task, index) => {
            refocusId.current = task.id;
            board.move(task, status, index);
          }}
        />
      ))}
    </div>
  );
}

export function TaskBoard(props: TaskBoardProps) {
  const idx = useBoardIndexes(props);
  const board = useBoardState(props, idx);
  const refocusId = useRef<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = refocusId.current;
    if (!id) return;
    const handle = boardRef.current?.querySelector<HTMLElement>(`[data-reorder-handle="${id}"]`);
    if (!handle) return;
    handle.focus();
    refocusId.current = null;
  }, [props.tasks]);

  const cardContext = buildBoardCardContext(props, idx, {
    draggedId: board.draggedId,
    onStartDrag: board.setDraggedId,
    onEndDrag: board.endDrag,
  });
  const sectionProps: BoardSectionsProps = {
    tasks: props.tasks,
    board,
    cardContext,
    refocusId,
    onStatusChange: props.onStatusChange,
  };

  return (
    <div ref={boardRef} className="flex flex-col gap-5">
      <BacklogBoardSection {...sectionProps} />
      <ActiveColumnsGrid {...sectionProps} />
      {board.showArchived && (
        <ArchivedSection
          archivedTasks={board.archivedTasks}
          onClose={() => {
            board.setShowArchived(false);
          }}
          renderCard={(task) => (
            <BoardDraggableCard key={task.id} task={task} ctx={cardContext} includeRunState={false} />
          )}
        />
      )}
    </div>
  );
}
