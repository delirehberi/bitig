import { formatTaskCode, parseTaskCode } from "@bitig/core";
import { createContext, useContext } from "react";

/** localStorage key holding the basket as a JSON array of ticket codes. */
export const TASK_BASKET_STORAGE_KEY = "bitig.taskBasket";

/** Ticket codes (`BIT-64`) in the order they were added. Codes are unique across projects. */
export type TaskBasket = readonly string[];

export interface TaskBasketValue {
  readonly codes: TaskBasket;
  /** Adds the ticket code when it is not in the basket, removes it when it is. */
  readonly toggle: (code: string) => void;
  readonly clear: () => void;
}

/** Without a provider, task rows show no selection checkbox and no basket bar. */
export const TaskBasketContext = createContext<TaskBasketValue | undefined>(undefined);

/** The basket, or `undefined` outside a provider. */
export function useTaskBasket(): TaskBasketValue | undefined {
  return useContext(TaskBasketContext);
}

/** Adds the code when it is missing, removes it when present. */
export function toggleBasketCode(basket: TaskBasket, code: string): TaskBasket {
  return basket.includes(code) ? basket.filter((item) => item !== code) : [...basket, code];
}

/**
 * Reads the stored basket. Corrupt JSON or non-code entries are dropped, so a damaged value can
 * only ever make the basket smaller, never break the page. Codes are normalised to `KEY-N`.
 */
export function parseStoredBasket(raw: string | null): TaskBasket {
  if (raw === null) return [];
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch (error: unknown) {
    console.warn("Ignoring a corrupt task basket in localStorage", error);
    return [];
  }
  if (!Array.isArray(stored)) return [];
  const codes = new Set<string>();
  for (const item of stored) {
    if (typeof item !== "string") continue;
    const parsed = parseTaskCode(item);
    if (parsed !== null) codes.add(formatTaskCode(parsed.key, parsed.number));
  }
  return [...codes];
}
