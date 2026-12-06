/**
 * Small module-internal helpers for building feedback entities under
 * `exactOptionalPropertyTypes`. Not re-exported from the feedback index.
 */

/** Assigns `value` to `target[key]` only when it is not `undefined`. */
export function setIfDefined<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

/** Copies the list, or returns `undefined` when it is absent. Empty lists are kept. */
export function copyIfDefined(values: readonly string[] | undefined): string[] | undefined {
  return values === undefined ? undefined : [...values];
}

/** Copies the list, or returns `undefined` when it is absent, `null` or empty. */
export function copyNonEmpty(values: readonly string[] | null | undefined): string[] | undefined {
  return values === null || values === undefined || values.length === 0 ? undefined : [...values];
}
