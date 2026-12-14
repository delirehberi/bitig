import { NOTIFICATION_KIND_LABELS, type Notification } from "@bitig/core";
import { X } from "lucide-react";
import { useEffect } from "react";
import type { Toast } from "../../hooks/useNotificationToast";

const TOAST_DURATION_MS = 6_000;

interface NotificationToastProps {
  readonly toast: Toast | null;
  readonly onDismiss: () => void;
  readonly onOpen: (item: Notification) => void;
  readonly onOpenList: () => void;
}

/** The live region stays mounted, so screen readers announce a toast added to it. */
export function NotificationToast({ toast, onDismiss, onOpen, onOpenList }: NotificationToastProps) {
  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(onDismiss, TOAST_DURATION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [toast, onDismiss]);

  const item = toast?.item;
  return (
    <div role="status" className="fixed inset-x-3 top-3 z-(--z-toast) sm:left-auto sm:w-80">
      {toast !== null && (
        <div className="flex items-start gap-2 rounded-lg border border-rule-strong bg-paper p-3 shadow-lg">
          <button
            type="button"
            onClick={() => {
              onDismiss();
              if (item) onOpen(item);
              else onOpenList();
            }}
            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-focus"
          >
            <span className="block text-sm font-semibold text-ink">
              {item ? NOTIFICATION_KIND_LABELS[item.kind] : `${String(toast.count)} new notifications`}
            </span>
            <span className="block truncate text-xs text-ink-2">
              {item ? `${item.taskRef === item.taskId ? "" : `${item.taskRef} · `}${item.taskTitle}` : "Show all"}
            </span>
            {item && item.body !== "" && <span className="line-clamp-2 block text-xs text-ink-3">{item.body}</span>}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="shrink-0 rounded-md p-1 text-ink-3 hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
