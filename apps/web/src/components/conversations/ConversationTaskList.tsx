import { taskCode, type Project, type Task } from "@bitig/core";
import { Link } from "../../routing/Link";
import { taskPageHref } from "../../routing/router";
import { reviewStatusLabel } from "./conversation-tasks";

/** The details rail's "Tasks from this conversation" list (#BIT-275). */
export function ConversationTaskList({
  tasks,
  projects,
}: {
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
}) {
  if (tasks.length === 0) {
    return <p className="m-0 text-xs text-ink-3">The agent has not drafted any tasks here yet.</p>;
  }
  return (
    <ul aria-label="Tasks from this conversation" className="m-0 flex list-none flex-col gap-2 p-0 text-xs">
      {tasks.map((task) => {
        const code = taskCode(
          task,
          projects.find((project) => project.id === task.projectId),
        );
        return (
          <li key={task.id} className="flex min-w-0 flex-col gap-0.5">
            <Link
              href={taskPageHref(code ?? task.id)}
              className={`inline-flex max-w-full items-baseline gap-1.5 hover:text-accent-ink hover:underline focus-visible:outline-focus ${
                task.status === "archived" ? "text-ink-3 line-through" : "text-ink"
              }`}
            >
              {code && <span className="shrink-0 font-mono font-semibold text-accent-ink">{code}</span>}
              <span className="min-w-0 truncate">{task.title}</span>
            </Link>
            <span className="text-2xs text-ink-3">{reviewStatusLabel(task)}</span>
          </li>
        );
      })}
    </ul>
  );
}
