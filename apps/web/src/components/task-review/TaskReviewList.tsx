import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { TaskReviewCard } from "./TaskReviewCard";
import type { ReviewActions, ReviewProgress, ReviewTask } from "./types";

export interface TaskReviewListProps {
  readonly tasks: readonly ReviewTask[];
  readonly actions: ReviewActions;
  readonly progress: ReviewProgress;
}

function DraftedTasksHeader({
  totalCount,
  pendingCount,
  selectedCount,
  isApproveDisabled,
  onApproveSelected,
}: {
  readonly totalCount: number;
  readonly pendingCount: number;
  readonly selectedCount: number;
  readonly isApproveDisabled: boolean;
  readonly onApproveSelected: () => void;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-xs font-semibold text-ink">
        {totalCount} drafted tasks · {pendingCount} awaiting approval
      </h3>
      {pendingCount > 0 && (
        <button
          type="button"
          disabled={isApproveDisabled}
          onClick={onApproveSelected}
          className="inline-flex items-center gap-1 rounded-md border border-ok/30 bg-ok-soft px-2.5 py-1.5 text-2xs font-semibold text-ok disabled:opacity-50"
        >
          <ShieldCheck size={12} aria-hidden="true" />
          Approve selected ({selectedCount})
        </button>
      )}
    </header>
  );
}

function usePendingTaskSelection(tasks: readonly ReviewTask[]) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const pending = tasks.filter((task) => task.state === "pending");
  const selected = pending.filter((task) => !unticked.has(task.id)).map((task) => task.id);

  function toggle(id: string) {
    setUnticked((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return { unticked, pending, selected, toggle };
}

/**
 * Tasks drafted together (#BIT-275). A single task is just its card; several become one review list
 * where pending tasks start selected and are approved in one step.
 */
export function TaskReviewList({ tasks, actions, progress }: TaskReviewListProps) {
  const { unticked, pending, selected, toggle } = usePendingTaskSelection(tasks);
  const [first] = tasks;
  if (!first) return null;
  if (tasks.length === 1) return <TaskReviewCard task={first} actions={actions} progress={progress} />;

  const isApproveDisabled = selected.length === 0 || selected.some((id) => progress.busyIds.has(id));

  return (
    <section
      aria-label="Drafted tasks"
      className="flex min-w-0 flex-col gap-2 rounded-md border border-rule-strong bg-paper-2 p-2.5"
    >
      <DraftedTasksHeader
        totalCount={tasks.length}
        pendingCount={pending.length}
        selectedCount={selected.length}
        isApproveDisabled={isApproveDisabled}
        onApproveSelected={() => {
          actions.onApprove(selected);
        }}
      />
      {tasks.map((task) => (
        <TaskReviewCard
          key={task.id}
          task={task}
          actions={actions}
          progress={progress}
          leading={
            task.state === "pending" ? (
              <input
                type="checkbox"
                aria-label={`Select ${task.code ?? task.title}`}
                checked={!unticked.has(task.id)}
                onChange={() => {
                  toggle(task.id);
                }}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
            ) : undefined
          }
        />
      ))}
    </section>
  );
}
