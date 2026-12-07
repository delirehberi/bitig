import { RUN_LEVEL_KEY_MAX, type RunLevel } from "@bitig/core";
import type { SaveRunLevelsInput } from "../../services/run-orchestration";

/** One level row in the Task levels editor (#BIT-188). `key` is fixed once saved; renaming changes `label`. */
export interface LevelDraft {
  /** Stable React key and identity of rows that were never saved. */
  readonly rowId: string;
  /** The saved key, or `undefined` for a new level (derived from its label on save). */
  readonly key: string | undefined;
  readonly label: string;
  readonly description: string;
}

const FALLBACK_KEY = "level";
const NON_KEY_CHARS = /[^a-z0-9]+/g;
const EDGE_DASHES = /^-+|-+$/g;

/** Turns a label into a run level key (`^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$`) not in `taken`. */
export function levelKeyFromLabel(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(NON_KEY_CHARS, "-")
      .replace(EDGE_DASHES, "")
      .slice(0, RUN_LEVEL_KEY_MAX)
      .replace(EDGE_DASHES, "") || FALLBACK_KEY;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${String(n)}`;
    const candidate = `${base.slice(0, RUN_LEVEL_KEY_MAX - suffix.length).replace(EDGE_DASHES, "")}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Builds editor rows from `GET /api/orgs/:id/run-levels`. Models are mapped in the model level grid (BIT-296). */
export function draftsFromServer(levels: readonly RunLevel[]): LevelDraft[] {
  return [...levels]
    .sort((a, b) => a.order - b.order)
    .map((level) => ({
      rowId: `saved:${level.key}`,
      key: level.key,
      label: level.label,
      description: level.description,
    }));
}

/** The first problem that stops a save, or `undefined` when the drafts can be saved. */
export function validateDrafts(drafts: readonly LevelDraft[]): string | undefined {
  if (drafts.length === 0) return "Keep at least one level.";
  const blankLabel = drafts.find((d) => d.label.trim().length === 0);
  if (blankLabel) return "Every level needs a name.";
  const blankDescription = drafts.find((d) => d.description.trim().length === 0);
  if (blankDescription) return `Describe when to use "${blankDescription.label.trim()}"; the router reads it.`;
  return undefined;
}

/**
 * The `PUT /api/orgs/:id/run-levels` body: order follows the rows. No models are sent, so the server
 * keeps the level models the model level grid derives (BIT-296).
 */
export function toSaveInput(
  drafts: readonly LevelDraft[],
  replacementKeys?: Readonly<Record<string, string>>,
): { input: SaveRunLevelsInput; keys: string[] } {
  const taken = new Set(drafts.flatMap((d) => (d.key ? [d.key] : [])));
  const keys = drafts.map((d) => {
    if (d.key) return d.key;
    const key = levelKeyFromLabel(d.label, taken);
    taken.add(key);
    return key;
  });
  return {
    keys,
    input: {
      levels: drafts.map((d, index) => ({
        key: keys[index] ?? "",
        label: d.label.trim(),
        description: d.description.trim(),
        order: index,
      })),
      ...(replacementKeys && Object.keys(replacementKeys).length > 0 ? { replacementKeys } : {}),
    },
  };
}

/** Saved keys no longer in the drafts. */
export function removedKeys(savedKeys: readonly string[], drafts: readonly LevelDraft[]): string[] {
  const kept = new Set(drafts.flatMap((d) => (d.key ? [d.key] : [])));
  return savedKeys.filter((key) => !kept.has(key));
}
