/** REST client for the notification center (#BIT-317, apps/worker/src/routes/notifications.ts). */
import { NotificationPageSchema, type NotificationPage } from "@bitig/core";
import { request } from "./run-orchestration";

const INBOX_PATH = "/api/notifications";

const isPage = (body: unknown): body is NotificationPage => NotificationPageSchema.safeParse(body).success;
const isEmpty = (body: unknown): body is undefined => body === undefined;

export function fetchNotifications(options: { before?: string; signal?: AbortSignal }): Promise<NotificationPage> {
  const query = options.before === undefined ? "" : `?before=${encodeURIComponent(options.before)}`;
  return request(
    `${INBOX_PATH}${query}`,
    { signal: options.signal, withActiveOrg: true, fallback: "Could not load notifications" },
    isPage,
  );
}

function post(suffix: string, fallback: string): Promise<undefined> {
  return request(`${INBOX_PATH}/${suffix}`, { method: "POST", withActiveOrg: true, fallback }, isEmpty);
}

export function markNotificationRead(id: string): Promise<undefined> {
  return post(`${encodeURIComponent(id)}/read`, "Could not mark the notification read");
}

export function markAllNotificationsRead(): Promise<undefined> {
  return post("read-all", "Could not mark notifications read");
}
