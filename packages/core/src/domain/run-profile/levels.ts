import { z } from "zod";
import { parseOrThrow } from "../errors";
import { T3ModelSelectionSchema } from "../t3/models";

const RUN_LEVEL_KEY_MIN = 1;
export const RUN_LEVEL_KEY_MAX = 64;
export const RUN_LEVEL_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
const RUN_LEVEL_LABEL_MAX = 120;
const RUN_LEVEL_DESCRIPTION_MAX = 1000;
const RUN_LEVELS_MAX_COUNT = 50;
/**
 * A level key slug (e.g. `cheap`, `standard`, `strong`, or any custom slug).
 * Trimmed and lowercased on parse.
 */
export const RunLevelKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(RUN_LEVEL_KEY_MIN)
  .max(RUN_LEVEL_KEY_MAX)
  .regex(
    RUN_LEVEL_KEY_PATTERN,
    "Run level key must be 1-64 lowercase letters, digits, hyphens or underscores, starting and ending with a letter or digit",
  );

export type RunLevelKey = z.output<typeof RunLevelKeySchema>;

export const RunLevelLabelSchema = z.string().trim().min(1).max(RUN_LEVEL_LABEL_MAX);
export const RunLevelDescriptionSchema = z.string().trim().min(1).max(RUN_LEVEL_DESCRIPTION_MAX);
export const RunLevelOrderSchema = z.number().int().nonnegative();

/**
 * One configurable task level in an organisation's ordered list (#BIT-184).
 * Maps to an optional `T3ModelSelection` (provider instance, model, and options such as effort).
 */
export const RunLevelSchema = z.strictObject({
  key: RunLevelKeySchema,
  label: RunLevelLabelSchema,
  description: RunLevelDescriptionSchema,
  order: RunLevelOrderSchema,
  selection: T3ModelSelectionSchema.exactOptional(),
});

export type RunLevel = z.output<typeof RunLevelSchema>;

/**
 * The organisation's ordered list of run levels.
 * Keys must be unique across the list.
 */
export const RunLevelMapSchema = z
  .array(RunLevelSchema)
  .max(RUN_LEVELS_MAX_COUNT)
  .refine((levels) => new Set(levels.map((level) => level.key)).size === levels.length, {
    message: "Run level keys must be unique",
  });

/**
 * Default run levels (`cheap`, `standard`, `strong`) with default "when to use"
 * descriptions, used to seed a new organisation (#BIT-184).
 */
export const DEFAULT_RUN_LEVELS: readonly RunLevel[] = [
  {
    key: "cheap",
    label: "Cheap",
    description:
      "Fast, low-cost tasks: small copy or config tweaks, simple renames, straightforward tests, and well-scoped single-file edits.",
    order: 0,
  },
  {
    key: "standard",
    label: "Standard",
    description:
      "Everyday feature work, bug fixes, API endpoints, database migrations, and multi-file changes with clear requirements.",
    order: 1,
  },
  {
    key: "strong",
    label: "Strong",
    description:
      "Complex architecture, tricky concurrency or state bugs, security-sensitive code, subtle refactors, UI design, and umbrella orchestration.",
    order: 2,
  },
] as const;

/** Normalize and sort a list of run levels by `order` ascending (ties broken by array position / key). */
export function sortRunLevels(levels: Iterable<RunLevel>): RunLevel[] {
  return [...levels]
    .map((level, index) => ({ level, index }))
    .sort((a, b) => a.level.order - b.level.order || a.index - b.index || a.level.key.localeCompare(b.level.key))
    .map(({ level }) => ({
      ...level,
      ...(level.selection
        ? {
            selection: {
              ...level.selection,
              ...(level.selection.options ? { options: level.selection.options.map((o) => ({ ...o })) } : {}),
            },
          }
        : {}),
    }));
}

/** Find the next higher run level after `key` when ordered by `order`. Returns `undefined` if `key` is unknown or already the highest level. */
export function nextLevelUp(levels: Iterable<RunLevel>, key: string): RunLevel | undefined {
  const normalizedKey = key.trim().toLowerCase();
  if (!normalizedKey) return undefined;
  const sorted = sortRunLevels(levels);
  const index = sorted.findIndex((level) => level.key === normalizedKey);
  if (index < 0 || index + 1 >= sorted.length) return undefined;
  return sorted[index + 1];
}
/** Validate and parse a `RunLevel` or throw `ValidationError`. */
export function parseRunLevel(input: unknown, context = "runLevel"): RunLevel {
  return parseOrThrow(RunLevelSchema, input, context);
}

/** Validate and parse a `RunLevelMap` or throw `ValidationError`. */
export function parseRunLevelMap(input: unknown, context = "runLevelMap"): RunLevel[] {
  return sortRunLevels(parseOrThrow(RunLevelMapSchema, input, context));
}
