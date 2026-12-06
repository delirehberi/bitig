import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Archive, Inbox, X } from "lucide-react";
import {
  TASK_STATUSES,
  buildUmbrellaIndex,
  resolveParentLink,
  type AgentRun,
  type AgentRunChild,
  type HierarchyMode,
  type Project,
  type T3ProjectActiveSession,
  type Task,
  type TaskStatus,
  type UmbrellaIndex,
  type UpdateTaskInput,
} from "@bitig/core";
import { TaskCard } from "./TaskCard";
import { planMove } from "./reorder";
import { threadUpdatedAtFor } from "./task-run-liveness";

export interface TaskMove {
  readonly task: Task;
  readonly patch: UpdateTaskInput;
}

interface TaskBoardProps {
  /** Visible tasks in `compareTasks` order; each column keeps it. */
  readonly tasks: Task[];
  /** Full workspace task list, used to resolve parent chips and avoid hidden order collisions (#BIT-256). */
  readonly allTasks?: readonly Task[] | undefined;
  readonly projects: Project[];
  readonly agentRuns?: readonly AgentRun[] | undefined;
  /** Live T3 sessions, for each run's thread `updatedAt` on the cards (BIT-253). */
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
  /** Approves a task an agent or webhook created; omit to show the flag read-only. */
  readonly onApprove?: ((task: Task) => void) | undefined;
  /** Writes for a drag-and-drop or keyboard move; the moved task comes first. */
  readonly onMove: (moves: readonly TaskMove[]) => void;
  /** Whether to show the project name badge on each card; defaults to true. */
  readonly showProject?: boolean;
}

const ACTIVE_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "done"];
const ARCHIVE_ICON_SIZE = 15;
const BACKLOG_COLUMN = "backlog";

const COLUMN_CONFIG: Record<
  TaskStatus,
  { label: string; dotClass: string }
> = {
  todo: { label: "To Do", dotClass: "bg-rule-strong" },
  in_progress: { label: "In Progress", dotClass: "bg-accent" },
  done: { label: "Done", dotClass: "bg-ok" },
  archived: { label: "Archived", dotClass: "bg-ink-3" },
};

interface DropTarget {
  readonly status: TaskStatus | typeof BACKLOG_COLUMN;
  /** Position among the column's cards, not counting the dragged one. */
  readonly index: number;
}

export function TaskBoard({
  tasks,
  allTasks,
  projects,
  agentRuns,
  activeSessions,
  now,
  umbrellaChildren,
  umbrellaIndex,
  hierarchyMode,
  onView,
  onEdit,
  onRoleChange,
  onDelete,
  onComplete,
  onStatusChange,
  onMoveToBacklog,
  onApprove,
  onMove,
  showProject = true,
}: TaskBoardProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // A keyboard move re-renders the card elsewhere; keep focus on its handle.
  const refocusId = useRef<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const runsByTaskId = new Map((agentRuns ?? []).map((r) => [r.taskId, r]));
  const sourceTasks = allTasks ?? tasks;
  const allTasksById = useMemo(() => new Map(sourceTasks.map((t) => [t.id, t])), [sourceTasks]);
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const visibleTaskIds = useMemo(() => new Set(tasks.map((t) => t.id)), [tasks]);
  const resolvedUmbrellaIndex = useMemo(
    () =>
      umbrellaIndex ??
      buildUmbrellaIndex({
        tasks: sourceTasks,
        projects,
        runs: agentRuns,
        runChildren: umbrellaChildren,
        ...(hierarchyMode ? { mode: hierarchyMode } : {}),
      }),
    [umbrellaIndex, sourceTasks, projects, agentRuns, umbrellaChildren, hierarchyMode],
  );

  const columns = new Map(
    TASK_STATUSES.map((status) => [
      status,
      tasks.filter((t) => t.pendingApproval !== true && t.status === status),
    ]),
  );
  const backlogTasks = tasks.filter((task) => task.pendingApproval === true);
  const archivedTasks = columns.get("archived") ?? [];

  useEffect(() => {
    const id = refocusId.current;
    if (!id) return;
    const handle = boardRef.current?.querySelector<HTMLElement>(
      `[data-reorder-handle="${id}"]`,
    );
    if (!handle) return;
    handle.focus();
    refocusId.current = null;
  }, [tasks]);

  function reservedOrdersForStatus(status: TaskStatus): ReadonlySet<number> {
    const reserved = new Set<number>();
    for (const candidate of sourceTasks) {
      if (visibleTaskIds.has(candidate.id)) continue;
      if (candidate.pendingApproval === true || candidate.status !== status) continue;
      if (candidate.order !== undefined) reserved.add(candidate.order);
    }
    return reserved;
  }

  function reservedOrdersForBacklog(): ReadonlySet<number> {
    const reserved = new Set<number>();
    for (const candidate of sourceTasks) {
      if (visibleTaskIds.has(candidate.id)) continue;
      if (candidate.pendingApproval !== true) continue;
      if (candidate.order !== undefined) reserved.add(candidate.order);
    }
    return reserved;
  }

  function parentCardProps(task: Task) {
    const parentTask = resolveParentLink(task, allTasksById, projectsById);
    const parentEntity = parentTask ? allTasksById.get(parentTask.id) : undefined;
    return {
      parentTask,
      onViewParent: parentEntity
        ? () => {
            onView(parentEntity);
          }
        : undefined,
    };
  }

  function move(task: Task, status: TaskStatus, index: number) {
    if (task.pendingApproval === true && status !== "todo") return;
    const column = columns.get(status) ?? [];
    const changes = planMove(column, task, index, reservedOrdersForStatus(status));
    const statusChanged = task.status !== status;
    const promotedFromBacklog = task.pendingApproval === true;
    if (changes.length === 0 && !statusChanged) return;
    const moves = changes.map(({ task: t, order }): TaskMove => ({
      task: t,
      patch:
        t.id === task.id && promotedFromBacklog
          ? { status: "todo", pendingApproval: null, order }
          : t.id === task.id && statusChanged
            ? { status, order }
            : { order },
    }));
    onMove(moves);
  }

  function reorderBacklog(task: Task, index: number) {
    const changes = planMove(backlogTasks, task, index, reservedOrdersForBacklog());
    if (changes.length === 0) return;
    onMove(changes.map(({ task: changedTask, order }): TaskMove => ({
      task: changedTask,
      patch: changedTask.id === task.id && task.pendingApproval !== true
        ? { status: "todo", pendingApproval: true, order }
        : { order },
    })));
  }

  function dropIndex(event: DragEvent<HTMLElement>, status: TaskStatus | typeof BACKLOG_COLUMN): number {
    const cards = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>("[data-task-id]"),
    ).filter((el) => el.dataset.taskId !== draggedId);
    const below = cards.findIndex((el) => {
      const rect = el.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2;
    });
    const column = status === BACKLOG_COLUMN ? backlogTasks : columns.get(status) ?? [];
    return below === -1 ? column.filter((t) => t.id !== draggedId).length : below;
  }

  function endDrag() {
    setDraggedId(null);
    setDropTarget(null);
  }

  return (
    <div ref={boardRef} className="flex flex-col gap-5">
      <div
        data-testid="column-backlog"
        onDragOver={(event) => {
          if (!draggedId) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget({ status: BACKLOG_COLUMN, index: dropIndex(event, BACKLOG_COLUMN) });
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          const task = tasks.find((candidate) => candidate.id === draggedId);
          if (task) reorderBacklog(task, dropIndex(event, BACKLOG_COLUMN));
          endDrag();
        }}
        className={`flex flex-col rounded-lg border bg-paper-2/60 p-4 transition-colors ${
          dropTarget?.status === BACKLOG_COLUMN ? "border-accent/50" : "border-rule"
        }`}
      >
        <div className="mb-3 flex items-center gap-2">
          <Inbox size={ARCHIVE_ICON_SIZE} className="text-ink-3" aria-hidden="true" />
          <h3 className="m-0 font-display text-sm font-bold text-ink">Backlog</h3>
          <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
            {backlogTasks.length}
          </span>
        </div>

        {backlogTasks.length === 0 ? (
          <div className="flex min-h-[120px] items-center justify-center rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
            No tasks awaiting approval
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {backlogTasks.map((task) => (
              <div
                key={task.id}
                data-task-id={task.id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", task.title);
                  setDraggedId(task.id);
                }}
                onDragEnd={endDrag}
                className={task.id === draggedId ? "opacity-40" : ""}
              >
                <TaskCard
                  task={task}
                  projects={projects}
                  agentRun={runsByTaskId.get(task.id)}
                  threadUpdatedAt={threadUpdatedAtFor(runsByTaskId.get(task.id), activeSessions ?? [])}
                  now={now}
                  umbrellaProgress={resolvedUmbrellaIndex.progressFor(task.id)}
                  {...parentCardProps(task)}
                  showProject={showProject}
                  onView={onView}
                  onEdit={onEdit}
                  onRoleChange={onRoleChange}
                  onDelete={onDelete}
                  onComplete={onComplete}
                  onStatusChange={onStatusChange}
                  onMoveToBacklog={onMoveToBacklog}
                  onApprove={onApprove}
                  onReorder={(direction) => {
                    const index = backlogTasks.indexOf(task) + direction;
                    if (index < 0 || index >= backlogTasks.length) return;
                    refocusId.current = task.id;
                    reorderBacklog(task, index);
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {ACTIVE_STATUSES.map((status) => {
          const colTasks = columns.get(status) ?? [];
          const config = COLUMN_CONFIG[status];
          const visible = colTasks.filter((t) => t.id !== draggedId);
          const indicatorAt = dropTarget?.status === status ? dropTarget.index : null;

          return (
            <div
              key={status}
              data-testid={`column-${status}`}
              onDragOver={(e) => {
                if (!draggedId) return;
                const draggedTask = tasks.find((task) => task.id === draggedId);
                if (draggedTask?.pendingApproval === true && status !== "todo") return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const index = dropIndex(e, status);
                if (dropTarget?.status !== status || dropTarget.index !== index) {
                  setDropTarget({ status, index });
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const task = tasks.find((t) => t.id === draggedId);
                if (task) move(task, status, dropIndex(e, status));
                endDrag();
              }}
              className={`flex flex-col rounded-lg border bg-paper-2/60 p-4 transition-colors ${
                indicatorAt !== null ? "border-accent/50" : "border-rule"
              }`}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className={`size-2 rounded-full ${config.dotClass}`} />
                  <h3 className="m-0 font-display text-sm font-bold text-ink">{config.label}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {status === "done" && colTasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        for (const task of colTasks) {
                          onStatusChange(task, "archived");
                        }
                      }}
                      className="rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
                    >
                      Archive all
                    </button>
                  )}
                  <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
                    {colTasks.length}
                  </span>
                  {status === "done" && (
                    <button
                      type="button"
                      data-testid="toggle-archived-tasks"
                      aria-label={`Archived tasks (${String(archivedTasks.length)})`}
                      aria-pressed={showArchived}
                      title={
                        showArchived
                          ? "Hide archived tasks"
                          : `Show archived tasks (${String(archivedTasks.length)})`
                      }
                      onClick={() => {
                        setShowArchived((prev) => !prev);
                      }}
                      onDragOver={(e) => {
                        if (!draggedId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = "move";
                        if (dropTarget?.status !== "archived") {
                          setDropTarget({ status: "archived", index: archivedTasks.length });
                        }
                      }}
                      onDragLeave={(e) => {
                        e.stopPropagation();
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setDropTarget(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const task = tasks.find((t) => t.id === draggedId);
                        if (task) move(task, "archived", archivedTasks.length);
                        endDrag();
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-semibold transition-colors focus-visible:outline-focus ${
                        dropTarget?.status === "archived"
                          ? "border-accent bg-accent-soft text-accent-ink"
                          : showArchived
                            ? "border-rule-strong bg-paper-3 text-ink"
                            : "border-rule bg-paper text-ink-3 hover:bg-paper-2 hover:text-ink"
                      }`}
                    >
                      <Archive size={ARCHIVE_ICON_SIZE} aria-hidden="true" />
                      {archivedTasks.length > 0 && (
                        <span className="font-mono">{archivedTasks.length}</span>
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 min-h-[120px]">
                {colTasks.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
                    {indicatorAt !== null ? "Drop here" : "No tasks"}
                  </div>
                ) : (
                  colTasks.map((task) => {
                    const position = visible.indexOf(task);
                    return (
                      <div
                        key={task.id}
                        data-task-id={task.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          // Firefox only starts a drag when some data is set.
                          e.dataTransfer.setData("text/plain", task.title);
                          setDraggedId(task.id);
                        }}
                        onDragEnd={endDrag}
                        className={`relative ${task.id === draggedId ? "opacity-40" : ""}`}
                      >
                        {indicatorAt !== null && position === indicatorAt && <DropIndicator />}
                        <TaskCard
                          task={task}
                          projects={projects}
                          agentRun={runsByTaskId.get(task.id)}
                          threadUpdatedAt={threadUpdatedAtFor(runsByTaskId.get(task.id), activeSessions ?? [])}
                          now={now}
                          umbrellaProgress={resolvedUmbrellaIndex.progressFor(task.id)}
                          {...parentCardProps(task)}
                          showProject={showProject}
                          onView={onView}
                          onEdit={onEdit}
                          onRoleChange={onRoleChange}
                          onDelete={onDelete}
                          onComplete={onComplete}
                          onStatusChange={onStatusChange}
                          onMoveToBacklog={onMoveToBacklog}
                          onApprove={onApprove}
                          onReorder={(direction) => {
                            const index = colTasks.indexOf(task) + direction;
                            if (index < 0 || index >= colTasks.length) return;
                            refocusId.current = task.id;
                            move(task, status, index);
                          }}
                        />
                      </div>
                    );
                  })
                )}
                {indicatorAt !== null && indicatorAt === visible.length && visible.length > 0 && (
                  <div className="relative">
                    <DropIndicator />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showArchived && (
        <div
          data-testid="column-archived"
          className="flex flex-col rounded-lg border border-rule bg-paper-2/60 p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Archive size={ARCHIVE_ICON_SIZE} className="text-ink-3" aria-hidden="true" />
              <h3 className="m-0 font-display text-sm font-bold text-ink">
                {COLUMN_CONFIG.archived.label}
              </h3>
              <span className="rounded-pill bg-paper px-2 py-0.5 font-mono text-2xs font-semibold text-ink-2">
                {archivedTasks.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowArchived(false);
              }}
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
              {archivedTasks.map((task) => (
                <div
                  key={task.id}
                  data-task-id={task.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", task.title);
                    setDraggedId(task.id);
                  }}
                  onDragEnd={endDrag}
                  className={task.id === draggedId ? "opacity-40" : ""}
                >
                  <TaskCard
                    task={task}
                    projects={projects}
                    umbrellaProgress={resolvedUmbrellaIndex.progressFor(task.id)}
                    {...parentCardProps(task)}
                    showProject={showProject}
                    onView={onView}
                    onEdit={onEdit}
                    onRoleChange={onRoleChange}
                    onDelete={onDelete}
                    onComplete={onComplete}
                    onStatusChange={onStatusChange}
                    onMoveToBacklog={onMoveToBacklog}
                    onApprove={onApprove}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DropIndicator() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 -top-2 h-0.5 rounded-pill bg-accent"
    />
  );
}
