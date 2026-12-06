import { taskCode } from "@bitig/core";
import { MainColumn } from "./TaskDetailPage/MainColumn";
import { TaskHeader } from "./TaskDetailPage/TaskHeader";
import { TaskRail } from "./TaskDetailPage/TaskRail";
import { TopBar } from "./TaskDetailPage/TopBar";
import type { TaskDetailPageProps } from "./TaskDetailPage/types";
import { useChecklistToggle } from "./TaskDetailPage/useChecklistToggle";
import { useMoreMenu } from "./TaskDetailPage/useMoreMenu";
import { useNeedsHumanClearedAt } from "./TaskDetailPage/useNeedsHumanClearedAt";
import { useTaskRunContext } from "./TaskDetailPage/useTaskRunContext";

export type { TaskDetailPageProps } from "./TaskDetailPage/types";

/**
 * Dedicated full-page task detail view (#BIT-168) structured as a chat-style thread:
 * description with subtasks first, followed by comments and inline events in chronological order,
 * a pinned composer and action bar at the bottom, and a side rail that collapses on narrow screens.
 */
export function TaskDetailPage(props: TaskDetailPageProps) {
  const { task, projects, onChecklistChange, onNotificationLevelChange } = props;
  const { checklist, onChecklistToggle } = useChecklistToggle(task, onChecklistChange);
  const needsHumanClearedAt = useNeedsHumanClearedAt(task.needsHuman);
  const menu = useMoreMenu();
  const run = useTaskRunContext(props);
  const project = projects.find((p) => p.id === task.projectId);
  const code = taskCode(task, project) ?? task.id;

  return (
    <div data-testid="task-detail-page" className="flex min-h-0 flex-1 flex-col">
      <TopBar task={task} projects={projects} project={project} code={code} />

      <TaskHeader
        task={task}
        project={project}
        run={run}
        onNotificationLevelChange={onNotificationLevelChange}
        onRoleChange={props.onRoleChange}
      />

      {/* Shell: Main column (scrolling thread + pinned dock) and Side rail (collapsible on narrow screens) */}
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-[minmax(0,1fr)]">
        <MainColumn
          page={props}
          project={project}
          code={code}
          run={run}
          menu={menu}
          checklist={checklist}
          onChecklistToggle={onChecklistToggle}
          needsHumanClearedAt={needsHumanClearedAt}
        />
        <TaskRail page={props} project={project} run={run} checklist={checklist} />
      </div>
    </div>
  );
}
