/** Readers for loosely typed JSON records returned by T3 MCP tools. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The first of `keys` that holds a string, trimmed. It can be blank. */
export function firstStringField(record: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") return value.trim();
  }
  return undefined;
}

/** The first of `keys` that holds a non-blank string, trimmed. */
export function firstTextField(record: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  return keys.map((key) => firstStringField(record, key)).find(Boolean);
}

/** A non-negative integer, such as a timeline position or a count. */
export function positionOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** A run ID; `null` means T3 reported that there is none. */
export function runIdOrUndefined(value: unknown): string | null | undefined {
  return typeof value === "string" || value === null ? value : undefined;
}

/** Maps the items of `raw`, dropping the ones `parse` rejects. Anything but an array is empty. */
export function parseItems<T>(raw: unknown, parse: (item: unknown) => T | undefined): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: unknown) => parse(item)).filter((item) => item !== undefined);
}

/** Drops `undefined` fields, so an absent value stays an absent key. */
export function omitUndefined<T extends object>(values: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

/** Drops falsy fields, such as an empty branch name. */
export function omitFalsy<T extends object>(
  values: T,
): { [K in keyof T]?: Exclude<T[K], undefined | null | false | "" | 0> } {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => Boolean(value))) as {
    [K in keyof T]?: Exclude<T[K], undefined | null | false | "" | 0>;
  };
}
