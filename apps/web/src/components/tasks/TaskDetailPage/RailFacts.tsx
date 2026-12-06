import type { ChecklistProgress, Project, Task } from "@bitig/core";
import { PRIORITY_LABELS, progressWidth } from "./utils";

function SubtaskProgress({ subtasks }: { readonly subtasks: ChecklistProgress }) {
  if (subtasks.total === 0) return <span className="text-ink-3">None</span>;
  return (
    <div className="w-full">
      <span className="tabular-nums">
        {subtasks.done} of {subtasks.total}
      </span>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-paper-2">
        <i
          className="block h-full bg-ok transition-all"
          style={{ width: progressWidth(subtasks.done, subtasks.total) }}
        />
      </div>
    </div>
  );
}

function Labels({ labels }: { readonly labels: readonly string[] }) {
  return (
    <div>
      <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Labels
      </dt>
      <dd className="m-0 flex flex-wrap gap-1">
        {labels.map((label) => (
          <span
            key={label}
            className="rounded-pill bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2"
          >
            #{label}
          </span>
        ))}
      </dd>
    </div>
  );
}

export function RailFacts({
  task,
  project,
  subtasks,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly subtasks: ChecklistProgress;
}) {
  return (
    <>
      <div>
        <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Project
        </dt>
        <dd className="m-0 text-xs text-ink">{project?.name ?? "—"}</dd>
      </div>

      <div>
        <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Priority
        </dt>
        <dd className="m-0 text-xs text-ink">
          {task.priority ? PRIORITY_LABELS[task.priority] : "—"}
        </dd>
      </div>

      <div>
        <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Subtasks
        </dt>
        <dd className="m-0 text-xs text-ink">
          <SubtaskProgress subtasks={subtasks} />
        </dd>
      </div>

      {task.dueDate && (
        <div>
          <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
            Due date
          </dt>
          <dd className="m-0 font-mono text-xs text-ink">{task.dueDate}</dd>
        </div>
      )}

      {task.labels && task.labels.length > 0 && <Labels labels={task.labels} />}
    </>
  );
}
