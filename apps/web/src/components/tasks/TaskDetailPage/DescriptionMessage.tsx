import type { ChecklistItem, Task } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { Markdown } from "../../Markdown";
import { ChecklistView } from "../Checklist";
import { initialsFor } from "../timeline/labels";

interface DescriptionBodyProps {
  readonly task: Task;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onChecklistToggle?: ((next: ChecklistItem[]) => void) | undefined;
}

function DescriptionBody({ task, checklist, onChecklistToggle }: DescriptionBodyProps) {
  const showChecklist = Boolean(checklist && checklist.length > 0) || Boolean(onChecklistToggle);
  return (
    <div className="rounded-md border border-rule bg-paper-2/40 p-3">
      {task.description ? (
        <Markdown content={task.description} className="text-sm text-ink" />
      ) : (
        <p className="m-0 text-sm text-ink-3">No description</p>
      )}
      {showChecklist && (
        <div className="mt-3 border-t border-rule pt-2.5">
          <ChecklistView checklist={checklist} task={task} onToggle={onChecklistToggle} />
        </div>
      )}
    </div>
  );
}

export function DescriptionMessage({
  task,
  creatorName,
  checklist,
  onChecklistToggle,
}: DescriptionBodyProps & { readonly creatorName: string }) {
  return (
    <article
      aria-label="Task description"
      className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5"
    >
      <div
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-md border border-rule bg-paper-2 text-2xs font-bold text-ink-2"
      >
        {initialsFor(creatorName)}
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-baseline gap-2 text-2xs text-ink-3">
          <strong className="text-xs font-semibold text-ink">{creatorName}</strong>
          <span className="rounded bg-paper-2 px-1.5 py-0.5 text-2xs font-medium text-ink-3">
            Description
          </span>
          <time dateTime={task.createdAt} title={formatFullTimestamp(task.createdAt)}>
            {formatTimeAgo(task.createdAt)}
          </time>
        </div>
        <DescriptionBody task={task} checklist={checklist} onChecklistToggle={onChecklistToggle} />
      </div>
    </article>
  );
}
