/** Pure updates of the loaded notification list. */
import type { Notification, NotificationPage } from "@bitig/core";

/** Replaces the newest page while keeping the older pages already loaded. */
export function refreshPage(current: NotificationPage | null, latest: NotificationPage): NotificationPage {
  const boundary = latest.nextBefore;
  if (current === null || boundary === null) return latest;
  const older = current.items.filter((item) => item.id < boundary);
  if (older.length === 0) return latest;
  return { ...latest, items: [...latest.items, ...older], nextBefore: current.nextBefore };
}

export function appendPage(current: NotificationPage, older: NotificationPage): NotificationPage {
  return { ...older, items: [...current.items, ...older.items] };
}

export function withRead(page: NotificationPage, id: string, readAt: string): NotificationPage {
  const unread = page.items.some((item) => item.id === id && item.readAt === null);
  if (!unread) return page;
  return {
    ...page,
    unreadCount: Math.max(0, page.unreadCount - 1),
    items: page.items.map((item) => (item.id === id ? { ...item, readAt } : item)),
  };
}

export function withAllRead(page: NotificationPage, readAt: string): NotificationPage {
  return { ...page, unreadCount: 0, items: page.items.map((item) => ({ ...item, readAt: item.readAt ?? readAt })) };
}

/** Unread entries newer than `newestSeen`. IDs are time ordered. */
export function arrivalsSince(page: NotificationPage, newestSeen: string): Notification[] {
  return page.items.filter((item) => item.readAt === null && item.id > newestSeen);
}
