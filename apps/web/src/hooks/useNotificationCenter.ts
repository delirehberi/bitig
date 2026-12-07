import type { Notification, NotificationPage } from "@bitig/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchNotifications, markAllNotificationsRead, markNotificationRead } from "../services/inbox";
import { appendPage, arrivalsSince, refreshPage, withAllRead, withRead } from "../services/inbox-pages";
import { useRealtimeEvent } from "./useRealtime";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Could not reach the Worker";
}

/**
 * Loads the newest notifications and keeps them current: on a realtime signal, a reconnect, and
 * when the tab becomes visible again. Nothing is fetched while it is hidden, so what arrived in
 * the meantime is announced together on return. The first load announces nothing.
 */
function useInboxPage(onArrive: (arrivals: readonly Notification[]) => void) {
  const [page, setPage] = useState<NotificationPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newestSeen = useRef<string | null>(null);
  const latestRequest = useRef<AbortController | null>(null);

  const apply = useCallback(
    (latest: NotificationPage) => {
      const seen = newestSeen.current;
      newestSeen.current = latest.items[0]?.id ?? seen ?? "";
      setPage((current) => refreshPage(current, latest));
      setError(null);
      if (seen !== null) onArrive(arrivalsSince(latest, seen));
    },
    [onArrive],
  );

  const refresh = useCallback((): Promise<void> => {
    if (newestSeen.current !== null && document.visibilityState === "hidden") return Promise.resolve();
    latestRequest.current?.abort();
    const controller = new AbortController();
    latestRequest.current = controller;
    return fetchNotifications({ signal: controller.signal }).then(
      (latest) => {
        if (!controller.signal.aborted) apply(latest);
      },
      (caught: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(caught));
      },
    );
  }, [apply]);

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "visible") void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      latestRequest.current?.abort();
    };
  }, [refresh]);

  useRealtimeEvent((event) => {
    if (event.type === "notifications.changed" || event.type === "sync") void refresh();
  });

  return { page, setPage, error, setError, refresh };
}

export function useNotificationCenter(onArrive: (arrivals: readonly Notification[]) => void) {
  const { page, setPage, error, setError, refresh } = useInboxPage(onArrive);

  /** Updates the list at once; if saving fails, reports it and reloads what the server has. */
  const save = async (update: (current: NotificationPage) => NotificationPage, send: () => Promise<unknown>) => {
    setPage((current) => (current === null ? null : update(current)));
    try {
      await send();
    } catch (caught) {
      await refresh();
      setError(messageOf(caught));
    }
  };

  const loadMore = async () => {
    if (!page?.nextBefore) return;
    try {
      const older = await fetchNotifications({ before: page.nextBefore });
      setPage((current) => (current === null ? older : appendPage(current, older)));
    } catch (caught) {
      setError(messageOf(caught));
    }
  };

  return {
    page,
    error,
    refresh,
    loadMore,
    markRead: (id: string) =>
      save(
        (current) => withRead(current, id, new Date().toISOString()),
        () => markNotificationRead(id),
      ),
    markAllRead: () => save((current) => withAllRead(current, new Date().toISOString()), markAllNotificationsRead),
  };
}
