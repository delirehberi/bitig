import {
  resolveParentLink,
  type AgentRun,
  type Project,
  type T3ProjectActiveSession,
  type Task,
  type TaskStatus,
  type UmbrellaIndex,
} from "@bitig/core";
import { TaskCard } from "../TaskCard";
import { threadUpdatedAtFor } from "../task-run-liveness";
import { DropIndicator } from "./BoardSections";

interface BoardCardActions {
  readonly showProject: boolean;
  readonly onView: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onRoleChange: ((task: Task, roleId: string | null) => unknown) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onMoveToBacklog: ((task: Task) => void) | undefined;
  readonly onApprove: ((task: Task) => void) | undefined;
}

export interface BoardCardContext {
  readonly projects: Project[];
  readonly allTasksById: ReadonlyMap<string, Task>;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly runsByTaskId: ReadonlyMap<string, AgentRun>;
  readonly resolvedUmbrellaIndex: UmbrellaIndex;
  readonly sessions: readonly T3ProjectActiveSession[];
  readonly now: Date | undefined;
  readonly draggedId: string | null;
  readonly onStartDrag: (taskId: string) => void;
  readonly onEndDrag: () => void;
  readonly actions: BoardCardActions;
}

export function BoardDraggableCard(props: {
  readonly task: Task;
  readonly ctx: BoardCardContext;
  readonly includeRunState: boolean;
  readonly indicatorBefore?: boolean;
  readonly onReorder?: ((direction: -1 | 1) => void) | undefined;
}) {
  const { task, ctx, includeRunState, indicatorBefore = false, onReorder } = props;
  const parentTask = resolveParentLink(task, ctx.allTasksById, ctx.projectsById);
  const parentEntity = parentTask ? ctx.allTasksById.get(parentTask.id) : undefined;
  const run = includeRunState ? ctx.runsByTaskId.get(task.id) : undefined;

  return (
    <div
      data-task-id={task.id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", task.title);
        ctx.onStartDrag(task.id);
      }}
      onDragEnd={ctx.onEndDrag}
      className={`relative ${task.id === ctx.draggedId ? "opacity-40" : ""}`}
    >
      {indicatorBefore && <DropIndicator />}
      <TaskCard
        task={task}
        projects={ctx.projects}
        agentRun={run}
        threadUpdatedAt={includeRunState ? threadUpdatedAtFor(run, ctx.sessions) : undefined}
        now={includeRunState ? ctx.now : undefined}
        umbrellaProgress={ctx.resolvedUmbrellaIndex.progressFor(task.id)}
        parentTask={parentTask}
        onViewParent={
          parentEntity
            ? () => {
                ctx.actions.onView(parentEntity);
              }
            : undefined
        }
        onReorder={onReorder}
        {...ctx.actions}
      />
    </div>
  );
}
