import { type T3ModelSelectionOption, T3ModelSelectionOptionsSchema, toTimestamp } from "@bitig/core";

export function nonEmptyTrimmed(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads the `model_options` JSON column. A value that is not valid JSON or not a list of
 * `{ id, value }` options is treated as absent: it only labels the run's model, so the run stays readable.
 */
export function parseModelOptions(raw: string | null): T3ModelSelectionOption[] | undefined {
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.warn("ignoring unreadable agent_runs.model_options", err);
    return undefined;
  }
  const result = T3ModelSelectionOptionsSchema.safeParse(parsed);
  return result.success && result.data.length > 0 ? result.data : undefined;
}

export function serializeModelOptions(options: readonly T3ModelSelectionOption[] | undefined): string | null {
  return options && options.length > 0 ? JSON.stringify(options) : null;
}

export function orNull<T>(value: T | undefined): T | null {
  return value ?? null;
}

/** The first value that is not `undefined`; `null` counts, since it clears a field. */
export function firstDefined<T>(...values: readonly (T | undefined)[]): T | undefined {
  return values.find((value) => value !== undefined);
}

/** Drops null columns, so optional domain fields stay absent. */
export function omitNullish(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value != null));
}

/** An optional epoch column as a domain timestamp. */
export function optionalTimestamp(value: number | null): string | undefined {
  return value === null ? undefined : toTimestamp(new Date(value));
}

/** Drops fields a patch leaves out; `null` stays, since it clears the column. */
export function omitUndefined<T extends object>(values: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}
