import type { Notification } from "@bitig/core";
import type { useNotificationCenter } from "../../hooks/useNotificationCenter";
import { NotificationItem } from "./NotificationItem";

const LINK_CLASS = "rounded-md text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-focus";

interface NotificationPanelProps {
  readonly center: ReturnType<typeof useNotificationCenter>;
  readonly onOpen: (item: Notification) => void;
}

function NotificationList({ center, onOpen }: NotificationPanelProps) {
  const { page, error } = center;
  if (page === null) {
    return error === null ? <p className="p-3 text-xs text-ink-3">Loading notifications…</p> : null;
  }
  if (page.items.length === 0) return <p className="p-3 text-xs text-ink-3">No notifications yet.</p>;
  return (
    <ul className="overflow-y-auto">
      {page.items.map((item) => (
        <NotificationItem key={item.id} item={item} onOpen={onOpen} />
      ))}
      {page.nextBefore !== null && (
        <li className="p-2 text-center">
          <button type="button" className={LINK_CLASS} onClick={() => void center.loadMore()}>
            Load older
          </button>
        </li>
      )}
    </ul>
  );
}

export function NotificationPanel({ center, onOpen }: NotificationPanelProps) {
  return (
    <section
      id="notification-panel"
      aria-label="Notifications"
      className="fixed inset-x-2 top-16 z-(--z-modal) flex max-h-[70dvh] flex-col rounded-lg border border-rule bg-paper p-2 shadow-lg sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-96"
    >
      <div className="flex items-center justify-between gap-2 border-b border-rule px-2.5 pb-2">
        <h2 className="text-sm font-semibold text-ink">Notifications</h2>
        {(center.page?.unreadCount ?? 0) > 0 && (
          <button type="button" className={LINK_CLASS} onClick={() => void center.markAllRead()}>
            Mark all read
          </button>
        )}
      </div>
      {center.error !== null && (
        <p role="alert" className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs text-danger">
          {center.error}
          <button type="button" className={LINK_CLASS} onClick={() => void center.refresh()}>
            Retry
          </button>
        </p>
      )}
      <NotificationList center={center} onOpen={onOpen} />
    </section>
  );
}
