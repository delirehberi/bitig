import { ListPlus, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import type { ReviewActions, ReviewTask } from "./types";

export interface TaskReviewButtonsProps {
  readonly task: ReviewTask;
  readonly actions: ReviewActions;
  readonly isBusy: boolean;
  readonly onEdit: () => void;
}

const ICON_SIZE = 12;
const BUTTON_CLASSES =
  "inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-2xs font-semibold transition-colors focus-visible:outline-focus disabled:opacity-50";
const APPROVE_CLASSES = `${BUTTON_CLASSES} border-ok/30 bg-ok-soft text-ok`;
const PLAIN_CLASSES = `${BUTTON_CLASSES} border-rule bg-paper text-ink-2 hover:bg-paper-3`;
const REJECT_CLASSES = `${BUTTON_CLASSES} border-danger/30 bg-danger-soft text-danger`;

function PendingApproveButtons({
  task,
  actions,
  isBusy,
}: {
  readonly task: ReviewTask;
  readonly actions: ReviewActions;
  readonly isBusy: boolean;
}) {
  const { onApproveAndQueue } = actions;
  return (
    <>
      <button
        type="button"
        disabled={isBusy}
        onClick={() => {
          actions.onApprove([task.id]);
        }}
        className={APPROVE_CLASSES}
      >
        <ShieldCheck size={ICON_SIZE} aria-hidden="true" />
        Approve
      </button>
      {onApproveAndQueue && task.code && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            onApproveAndQueue([task.id]);
          }}
          className={APPROVE_CLASSES}
        >
          <ListPlus size={ICON_SIZE} aria-hidden="true" />
          Approve and queue
        </button>
      )}
    </>
  );
}

/** Edit for any task still in play; approval and rejection only while it awaits review. */
export function TaskReviewButtons({ task, actions, isBusy, onEdit }: TaskReviewButtonsProps) {
  if (task.state === "rejected") return null;
  const isPending = task.state === "pending";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {isPending && <PendingApproveButtons task={task} actions={actions} isBusy={isBusy} />}
      <button type="button" disabled={isBusy} onClick={onEdit} className={PLAIN_CLASSES}>
        <Pencil size={ICON_SIZE} aria-hidden="true" />
        Edit
      </button>
      {isPending && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            actions.onReject(task.id);
          }}
          className={REJECT_CLASSES}
        >
          <Trash2 size={ICON_SIZE} aria-hidden="true" />
          Reject
        </button>
      )}
    </div>
  );
}
