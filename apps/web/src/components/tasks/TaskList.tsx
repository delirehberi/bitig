import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  buildUmbrellaIndex,
  compareTasks,
  type AgentRun,
  type AgentRunChild,
  type HierarchyMode,
  type Project,
  type T3ProjectActiveSession,
  type Task,
  type TaskStatus,
  type UmbrellaIndex,
} from "@bitig/core";
import { TaskListRow } from "./TaskListRow";

type SortColumn = "title" | "project" | "status" | "priority" | "dueDate";
type SortDirection = "asc" | "desc";

interface SortState {
  readonly column: SortColumn;
  readonly direction: SortDirection;
}

interface TaskListProps {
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
  readonly showProject?: boolean;
}

const SORT_ICON_SIZE = 12;

function compareOptionalStrings(a: string | undefined, b: string | undefined, direction: SortDirection): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const cmp = a.localeCompare(b, undefined, { sensitivity: "base" });
  return direction === "asc" ? cmp : -cmp;
}

function compareOptionalNumbers(a: number | undefined, b: number | undefined, direction: SortDirection): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const cmp = a - b;
  return direction === "asc" ? cmp : -cmp;
}

function priorityIndex(task: Task): number | undefined {
  return task.priority !== undefined ? TASK_PRIORITIES.indexOf(task.priority) : undefined;
}

function compareByColumn(a: Task, b: Task, sort: SortState, projectsById: ReadonlyMap<string, Project>): number {
  const { column, direction } = sort;
  const mult = direction === "asc" ? 1 : -1;
  if (column === "title") {
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) * mult;
  }
  if (column === "project") {
    return compareOptionalStrings(projectsById.get(a.projectId)?.name, projectsById.get(b.projectId)?.name, direction);
  }
  if (column === "status") {
    return (TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status)) * mult;
  }
  if (column === "priority") {
    return compareOptionalNumbers(priorityIndex(a), priorityIndex(b), direction);
  }
  return compareOptionalStrings(a.dueDate, b.dueDate, direction);
}

function sortTasksByColumn(
  tasks: readonly Task[],
  projectsById: ReadonlyMap<string, Project>,
  sort: SortState | null,
  showProject: boolean,
): Task[] {
  if (!sort || (sort.column === "project" && !showProject)) {
    return [...tasks];
  }
  return [...tasks].sort((a, b) => {
    const cmp = compareByColumn(a, b, sort, projectsById);
    return cmp !== 0 ? cmp : compareTasks(a, b);
  });
}

function SortHeaderCell({
  column,
  label,
  sort,
  onSort,
}: {
  readonly column: SortColumn;
  readonly label: string;
  readonly sort: SortState | null;
  readonly onSort: (column: SortColumn) => void;
}) {
  const activeDirection = sort?.column === column ? sort.direction : null;
  const ariaSort = activeDirection === "asc" ? "ascending" : activeDirection === "desc" ? "descending" : "none";

  return (
    <th scope="col" aria-sort={ariaSort} className="py-3 px-3">
      <button
        type="button"
        onClick={() => {
          onSort(column);
        }}
        className="inline-flex cursor-pointer items-center gap-1 font-[inherit] text-[inherit] transition-colors hover:text-ink focus-visible:outline-focus"
      >
        <span>{label}</span>
        {activeDirection === "asc" ? (
          <ArrowUp size={SORT_ICON_SIZE} aria-hidden="true" className="text-ink" />
        ) : activeDirection === "desc" ? (
          <ArrowDown size={SORT_ICON_SIZE} aria-hidden="true" className="text-ink" />
        ) : (
          <ArrowUpDown size={SORT_ICON_SIZE} aria-hidden="true" className="text-ink-3 opacity-60" />
        )}
      </button>
    </th>
  );
}

function TaskListHead({
  sort,
  showProject,
  onSort,
}: {
  readonly sort: SortState | null;
  readonly showProject: boolean;
  readonly onSort: (column: SortColumn) => void;
}) {
  return (
    <thead className="border-b border-rule bg-paper-2 font-display text-ink-2">
      <tr>
        <th scope="col" className="w-10 py-3 pl-4"></th>
        <SortHeaderCell column="title" label="Title" sort={sort} onSort={onSort} />
        {showProject && <SortHeaderCell column="project" label="Project" sort={sort} onSort={onSort} />}
        <SortHeaderCell column="status" label="Status" sort={sort} onSort={onSort} />
        <SortHeaderCell column="priority" label="Priority" sort={sort} onSort={onSort} />
        <SortHeaderCell column="dueDate" label="Due Date" sort={sort} onSort={onSort} />
        <th scope="col" className="py-3 pr-4 text-right">
          Actions
        </th>
      </tr>
    </thead>
  );
}

function useTaskListDerived(props: TaskListProps) {
  const sourceTasks = props.allTasks ?? props.tasks;
  const allTasksById = useMemo(() => new Map(sourceTasks.map((t) => [t.id, t])), [sourceTasks]);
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
  return { allTasksById, resolvedUmbrellaIndex };
}

function nextSortState(prev: SortState | null, column: SortColumn): SortState {
  if (prev?.column !== column) return { column, direction: "asc" };
  return { column, direction: prev.direction === "asc" ? "desc" : "asc" };
}

function TaskListBody({
  sortedTasks,
  projectsById,
  allTasksById,
  runsByTaskId,
  resolvedUmbrellaIndex,
  effectiveNow,
  showProject,
  listProps,
}: {
  readonly sortedTasks: readonly Task[];
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly allTasksById: ReadonlyMap<string, Task>;
  readonly runsByTaskId: ReadonlyMap<string, AgentRun>;
  readonly resolvedUmbrellaIndex: UmbrellaIndex;
  readonly effectiveNow: Date;
  readonly showProject: boolean;
  readonly listProps: TaskListProps;
}) {
  return (
    <tbody className="divide-y divide-rule font-body">
      {sortedTasks.map((task) => (
        <TaskListRow
          key={task.id}
          task={task}
          project={projectsById.get(task.projectId)}
          projectsById={projectsById}
          allTasksById={allTasksById}
          agentRun={runsByTaskId.get(task.id)}
          activeSessions={listProps.activeSessions ?? []}
          effectiveNow={effectiveNow}
          umbrellaProgress={resolvedUmbrellaIndex.progressFor(task.id)}
          showProject={showProject}
          onView={listProps.onView}
          onEdit={listProps.onEdit}
          onDelete={listProps.onDelete}
          onComplete={listProps.onComplete}
          onStatusChange={listProps.onStatusChange}
          onMoveToBacklog={listProps.onMoveToBacklog}
          onApprove={listProps.onApprove}
        />
      ))}
    </tbody>
  );
}

export function TaskList(props: TaskListProps) {
  const { showProject = true } = props;
  const [sort, setSort] = useState<SortState | null>(null);
  const { allTasksById, resolvedUmbrellaIndex } = useTaskListDerived(props);
  const activeTasks = props.tasks.filter((task) => task.status !== "archived");

  if (activeTasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-paper-2 p-12 text-center text-xs text-ink-3">
        No tasks found
      </div>
    );
  }

  const projectsById = new Map(props.projects.map((p) => [p.id, p]));
  const runsByTaskId = new Map((props.agentRuns ?? []).map((r) => [r.taskId, r]));
  const sortedTasks = sortTasksByColumn(activeTasks, projectsById, sort, showProject);
  const effectiveNow = props.now ?? new Date();

  return (
    <div className="overflow-x-auto rounded-lg border border-rule bg-paper shadow-xs">
      <table className="w-full text-left text-xs">
        <TaskListHead
          sort={sort}
          showProject={showProject}
          onSort={(column) => {
            setSort((prev) => nextSortState(prev, column));
          }}
        />
        <TaskListBody
          sortedTasks={sortedTasks}
          projectsById={projectsById}
          allTasksById={allTasksById}
          runsByTaskId={runsByTaskId}
          resolvedUmbrellaIndex={resolvedUmbrellaIndex}
          effectiveNow={effectiveNow}
          showProject={showProject}
          listProps={props}
        />
      </table>
    </div>
  );
}
