import { NOTIFICATION_KIND_LABELS, type Notification } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";

export function NotificationItem({
  item,
  onOpen,
}: {
  readonly item: Notification;
  readonly onOpen: (item: Notification) => void;
}) {
  const unread = item.readAt === null;
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          onOpen(item);
        }}
        className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left hover:bg-paper-2 focus-visible:outline-focus"
      >
        <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-pill ${unread ? "bg-accent" : ""}`} />
        <span className="min-w-0 flex-1">
          <span className={`block text-xs ${unread ? "font-semibold text-ink" : "text-ink-2"}`}>
            {NOTIFICATION_KIND_LABELS[item.kind]}
            {unread && <span className="sr-only"> (unread)</span>}
          </span>
          <span className="block truncate text-xs text-ink-2">
            {item.taskRef === item.taskId ? item.taskTitle : `${item.taskRef} · ${item.taskTitle}`}
          </span>
          {item.body !== "" && <span className="line-clamp-2 block text-xs text-ink-3">{item.body}</span>}
          <time
            dateTime={item.createdAt}
            title={formatFullTimestamp(item.createdAt)}
            className="block text-2xs text-ink-3"
          >
            {formatTimeAgo(item.createdAt)}
          </time>
        </span>
      </button>
    </li>
  );
}
