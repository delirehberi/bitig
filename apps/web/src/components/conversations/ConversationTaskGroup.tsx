import type { Project, Task } from "@bitig/core";
import { useRunProfiles } from "../../domain/run-profiles";
import { levelLabel } from "../tasks/run-profile-labels";
import { TaskReviewList } from "../task-review/TaskReviewList";
import { toReviewTask } from "./conversation-tasks";
import { useTaskReview, type ConversationTaskSource } from "./useTaskReview";

export interface ConversationTaskGroupProps {
  /** Tasks drafted in one turn of the conversation. */
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly source: ConversationTaskSource;
}

/** Connects the shared review list to this app's tasks, projects and run levels. */
export function ConversationTaskGroup({ tasks, projects, source }: ConversationTaskGroupProps) {
  const { actions, progress } = useTaskReview(source, projects);
  const { levels, profileFor } = useRunProfiles();
  const reviewTasks = tasks.map((task) => {
    const level = profileFor(task.id)?.level;
    return toReviewTask(
      task,
      projects.find((project) => project.id === task.projectId),
      level ? levelLabel(levels, level) : undefined,
    );
  });
  return <TaskReviewList tasks={reviewTasks} actions={actions} progress={progress} />;
}
