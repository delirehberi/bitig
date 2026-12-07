import type { Notification } from "@bitig/core";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useNotificationCenter } from "../../hooks/useNotificationCenter";
import { useNotificationToast } from "../../hooks/useNotificationToast";
import { navigate, taskHref } from "../../routing/router";
import { NotificationPanel } from "./NotificationPanel";
import { NotificationToast } from "./NotificationToast";

const ICON_SIZE = 16;
const MAX_BADGE_COUNT = 99;

function useDismissOutside(containerRef: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    function handlePointer(event: PointerEvent) {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) close();
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [containerRef, open, close]);
}

function BellButton({
  open,
  unread,
  onToggle,
}: {
  readonly open: boolean;
  readonly unread: number;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="notification-panel"
      aria-label={unread > 0 ? `Notifications, ${String(unread)} unread` : "Notifications"}
      title="Notifications"
      className="relative flex items-center justify-center rounded-pill border border-rule p-2 text-ink-2 hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
    >
      <Bell size={ICON_SIZE} aria-hidden="true" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 min-w-4 rounded-pill bg-accent-ink px-1 text-center text-2xs font-bold text-paper"
        >
          {unread > MAX_BADGE_COUNT ? `${String(MAX_BADGE_COUNT)}+` : unread}
        </span>
      )}
    </button>
  );
}

/** Header bell, notification list and toast (#BIT-317). */
export function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { toast, announce, dismiss } = useNotificationToast();
  const center = useNotificationCenter(announce);
  const [close] = useState(() => () => {
    setOpen(false);
  });
  useDismissOutside(containerRef, open, close);

  const openTask = (item: Notification) => {
    setOpen(false);
    void center.markRead(item.id);
    navigate(taskHref(item.taskRef));
  };

  return (
    <>
      <div ref={containerRef} className="relative shrink-0">
        <BellButton
          open={open}
          unread={center.page?.unreadCount ?? 0}
          onToggle={() => {
            setOpen((current) => !current);
          }}
        />
        {open && <NotificationPanel center={center} onOpen={openTask} />}
      </div>
      <NotificationToast
        toast={toast}
        onDismiss={dismiss}
        onOpen={openTask}
        onOpenList={() => {
          setOpen(true);
        }}
      />
    </>
  );
}
