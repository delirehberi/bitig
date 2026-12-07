import { MoreHorizontal, Trash2 } from "lucide-react";
import type { Task } from "@bitig/core";
import type { TaskActions } from "./ActionRow";
import type { MoreMenuState } from "./useMoreMenu";

function MenuItems({
  task,
  actions,
  onClose,
}: {
  readonly task: Task;
  readonly actions: TaskActions;
  readonly onClose: () => void;
}) {
  const { onMoveToBacklog, onDelete } = actions;
  return (
    <div
      role="menu"
      aria-label="More actions"
      className="absolute right-0 bottom-full z-overlay mb-1.5 flex min-w-[160px] flex-col rounded-md border border-rule bg-paper p-1 shadow-lg"
    >
      {task.pendingApproval !== true && onMoveToBacklog && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onMoveToBacklog(task);
          }}
          className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          Move to backlog
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(task);
        }}
        className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium text-danger transition-colors hover:bg-danger-soft focus-visible:outline-focus"
      >
        <Trash2 size={13} aria-hidden="true" />
        Delete
      </button>
    </div>
  );
}

export function MoreMenu({
  task,
  menu,
  actions,
}: {
  readonly task: Task;
  readonly menu: MoreMenuState;
  readonly actions: TaskActions;
}) {
  const { moreMenuOpen, setMoreMenuOpen, moreMenuRef } = menu;
  return (
    <div ref={moreMenuRef} className="relative">
      <button
        type="button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={moreMenuOpen}
        onClick={() => {
          setMoreMenuOpen((prev) => !prev);
        }}
        className="inline-flex items-center justify-center rounded-md border border-rule p-1.5 text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <MoreHorizontal size={15} aria-hidden="true" />
      </button>

      {moreMenuOpen && (
        <MenuItems
          task={task}
          actions={actions}
          onClose={() => {
            setMoreMenuOpen(false);
          }}
        />
      )}
    </div>
  );
}
