import type { Notification } from "@bitig/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { POPUP_SHOWN_EVENT, popupKeyForKind } from "../services/popup-events";

export interface Toast {
  readonly count: number;
  /** The only new notification; null when the toast sums up several. */
  readonly item: Notification | null;
}

/** The single in-app toast. Arrivals already shown as a browser popup are left out. */
export function useNotificationToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  const popups = useRef(new Set<string>());

  useEffect(() => {
    function remember(event: Event) {
      popups.current.add((event as CustomEvent<string>).detail);
    }
    window.addEventListener(POPUP_SHOWN_EVENT, remember);
    return () => {
      window.removeEventListener(POPUP_SHOWN_EVENT, remember);
    };
  }, []);

  const announce = useCallback((arrivals: readonly Notification[]) => {
    const fresh = arrivals.filter((item) => {
      const key = popupKeyForKind(item.taskRef, item.kind);
      return key === undefined || !popups.current.has(key);
    });
    popups.current.clear();
    if (fresh.length === 0) return;
    setToast((current) => {
      const count = (current?.count ?? 0) + fresh.length;
      return { count, item: count === 1 ? (fresh[0] ?? null) : null };
    });
  }, []);

  const dismiss = useCallback(() => {
    setToast(null);
  }, []);

  return { toast, announce, dismiss };
}
