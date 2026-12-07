import { toTimestamp } from "../../runtime/ids";

export function resolveEnabledFlag<Value extends boolean>(
  current: Value | undefined,
  patch: boolean | null | undefined,
): Value | true | undefined {
  if (patch === undefined) return current;
  return patch === true ? true : undefined;
}

/** `undefined` keeps the current value, `null` clears it, anything else replaces it. */
export function resolveClearable<T>(current: T | undefined, patch: T | null | undefined): T | undefined {
  if (patch === undefined) return current;
  if (patch === null) return undefined;
  return patch;
}

/**
 * Returns the timestamp for a modification. Never earlier than the previous
 * `updatedAt`, so a clock that steps backwards cannot reorder history.
 */
export function nextUpdatedAt(previous: string, now: Date): string {
  const candidate = toTimestamp(now);
  return Date.parse(candidate) >= Date.parse(previous) ? candidate : previous;
}
