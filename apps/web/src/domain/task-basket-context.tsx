import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  parseStoredBasket,
  TaskBasketContext,
  TASK_BASKET_STORAGE_KEY,
  toggleBasketCode,
  type TaskBasket,
} from "./task-basket";

function readStoredBasket(): TaskBasket {
  try {
    return parseStoredBasket(window.localStorage.getItem(TASK_BASKET_STORAGE_KEY));
  } catch (error: unknown) {
    console.warn("Could not read the task basket from localStorage", error);
    return [];
  }
}

interface TaskBasketProviderProps {
  /** The basket feeds the Cloudflare queue, so local mode renders without one. */
  readonly enabled: boolean;
  readonly children: ReactNode;
}

/** Keeps the task basket across pages and reloads; storage failures leave it in memory only. */
export function TaskBasketProvider({ enabled, children }: TaskBasketProviderProps) {
  const [codes, setCodes] = useState<TaskBasket>(readStoredBasket);

  useEffect(() => {
    try {
      window.localStorage.setItem(TASK_BASKET_STORAGE_KEY, JSON.stringify(codes));
    } catch (error: unknown) {
      console.warn("Could not save the task basket to localStorage", error);
    }
  }, [codes]);

  const toggle = useCallback((code: string) => {
    setCodes((previous) => toggleBasketCode(previous, code));
  }, []);
  const clear = useCallback(() => {
    setCodes([]);
  }, []);
  const value = useMemo(() => ({ codes, toggle, clear }), [codes, toggle, clear]);

  if (!enabled) return children;
  return <TaskBasketContext.Provider value={value}>{children}</TaskBasketContext.Provider>;
}
