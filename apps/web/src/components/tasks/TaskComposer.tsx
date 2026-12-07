import { TaskComposerView } from "./TaskComposerView";
import { useTaskComposerController, type TaskComposerProps } from "./use-task-composer";

export function TaskComposer(props: TaskComposerProps) {
  const viewProps = useTaskComposerController(props);
  return <TaskComposerView {...viewProps} />;
}
