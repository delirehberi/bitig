import { useState, type ReactNode } from "react";
import { TaskReviewButtons } from "./TaskReviewButtons";
import { TaskReviewEditForm } from "./TaskReviewEditForm";
import { TaskReviewSummary } from "./TaskReviewSummary";
import type { ReviewActions, ReviewProgress, ReviewTask } from "./types";

export interface TaskReviewCardProps {
  readonly task: ReviewTask;
  readonly actions: ReviewActions;
  readonly progress: ReviewProgress;
  /** Control shown before the card's content, e.g. the list's selection checkbox. */
  readonly leading?: ReactNode;
}

/** One drafted task, reviewable in place (#BIT-275). */
export function TaskReviewCard({ task, actions, progress, leading }: TaskReviewCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const isBusy = progress.busyIds.has(task.id);
  const error = progress.errors.get(task.id);

  return (
    <article
      aria-label={`Task ${task.code ?? task.title}`}
      aria-busy={isBusy}
      className="flex min-w-0 gap-2.5 rounded-md border border-rule bg-paper p-3"
    >
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {isEditing ? (
          <TaskReviewEditForm
            task={task}
            isBusy={isBusy}
            onSave={(edit) => actions.onSave(task.id, edit)}
            onClose={() => {
              setIsEditing(false);
            }}
          />
        ) : (
          <>
            <TaskReviewSummary task={task} />
            <TaskReviewButtons
              task={task}
              actions={actions}
              isBusy={isBusy}
              onEdit={() => {
                setIsEditing(true);
              }}
            />
          </>
        )}
        {error && (
          <p role="alert" className="m-0 text-2xs text-danger">
            {error}
          </p>
        )}
      </div>
    </article>
  );
}
