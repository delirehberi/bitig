import { useEffect, useMemo, useRef, useState } from "react";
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
import { ActiveStatusColumn } from "./task-board/ActiveStatusColumn";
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
  const runsByTaskId = useMemo(
    () => new Map((props.agentRuns ?? []).map((r) => [r.taskId, r])),
    [props.agentRuns],
  );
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
    [
      props.umbrellaIndex,
      sourceTasks,
      props.projects,
      props.agentRuns,
      props.umbrellaChildren,
      props.hierarchyMode,
    ],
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
      onDelete: props.onDelete,
      onComplete: props.onComplete,
      onStatusChange: props.onStatusChange,
      onMoveToBacklog: props.onMoveToBacklog,
      onApprove: props.onApprove,
    },
  };
}

function ActiveBoardColumnItem(props: {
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
        <BoardDraggableCard
          key={task.id}
          task={task}
          ctx={props.cardContext}
          includeRunState
          indicatorBefore={indicatorBefore}
          onReorder={(dir) => {
            const index = props.colTasks.indexOf(task) + dir;
            if (index >= 0 && index < props.colTasks.length) props.onReorderInColumn(task, index);
          }}
        />
      )}
    />
  );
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

export function TaskBoard(props: TaskBoardProps) {
  const idx = useBoardIndexes(props);
  const {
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
  } = useBoardState(props, idx);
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
    draggedId,
    onStartDrag: setDraggedId,
    onEndDrag: endDrag,
  });

  return (
    <div ref={boardRef} className="flex flex-col gap-5">
      <BacklogSection
        backlogTasks={backlogTasks}
        allVisibleTasks={props.tasks}
        draggedId={draggedId}
        dropTarget={dropTarget}
        onSetDropTarget={setDropTarget}
        onReorderBacklog={reorderBacklog}
        onEndDrag={endDrag}
        renderCard={(task) => (
          <BoardDraggableCard
            key={task.id}
            task={task}
            ctx={cardContext}
            includeRunState
            onReorder={(dir) => {
              const index = backlogTasks.indexOf(task) + dir;
              if (index < 0 || index >= backlogTasks.length) return;
              refocusId.current = task.id;
              reorderBacklog(task, index);
            }}
          />
        )}
      />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {ACTIVE_STATUSES.map((status) => (
          <ActiveBoardColumnItem
            key={status}
            status={status}
            colTasks={columns.get(status) ?? []}
            tasks={props.tasks}
            archivedCount={archivedTasks.length}
            showArchived={showArchived}
            onToggleArchived={() => {
              setShowArchived((prev) => !prev);
            }}
            draggedId={draggedId}
            dropTarget={dropTarget}
            onSetDropTarget={setDropTarget}
            onMoveToStatus={move}
            onStatusChange={props.onStatusChange}
            onEndDrag={endDrag}
            cardContext={cardContext}
            onReorderInColumn={(task, index) => {
              refocusId.current = task.id;
              move(task, status, index);
            }}
          />
        ))}
      </div>
      {showArchived && (
        <ArchivedSection
          archivedTasks={archivedTasks}
          onClose={() => {
            setShowArchived(false);
          }}
          renderCard={(task) => (
            <BoardDraggableCard key={task.id} task={task} ctx={cardContext} includeRunState={false} />
          )}
        />
      )}
    </div>
  );
}
