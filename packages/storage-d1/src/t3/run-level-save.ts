import { and, eq, notInArray } from "drizzle-orm";
import { runLevelModels, runLevels } from "../schema";
import { throwRunLevelIssue } from "./run-level-issue";
import type { RunLevelModelStore } from "./run-level-models";
import type { RunLevelReferenceStore } from "./run-level-references";
import type { RunLevelRowInput, RunLevelStore } from "./run-levels";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed } from "./values";
import {
  NotFoundError,
  parseOrThrow,
  type RunLevel,
  RunLevelDescriptionSchema,
  RunLevelKeySchema,
  RunLevelLabelSchema,
  type T3ModelSelection,
  T3ModelSelectionSchema,
} from "@bitig/core";

export interface SaveRunLevelsInput {
  levels: readonly {
    key: string;
    label: string;
    description: string;
    order?: number | undefined;
    selection?: T3ModelSelection | null | undefined;
  }[];
  models?:
    | readonly {
        levelKey: string;
        hostId?: string | null | undefined;
        selection: T3ModelSelection;
      }[]
    | undefined;
  replacementKeys?: Readonly<Record<string, string>> | undefined;
  defaultReplacementKey?: string | null | undefined;
  now?: number | undefined;
}

interface NormalizedRunLevel extends RunLevelRowInput {
  readonly selection: T3ModelSelection | null | undefined;
}

function normalizeRunLevel(item: SaveRunLevelsInput["levels"][number], index: number): NormalizedRunLevel {
  const label = `saveRunLevels levels[${String(index)}]`;
  return {
    key: parseOrThrow(RunLevelKeySchema, item.key, `${label}.key`),
    label: parseOrThrow(RunLevelLabelSchema, item.label, `${label}.label`),
    description: parseOrThrow(RunLevelDescriptionSchema, item.description, `${label}.description`),
    sortOrder: item.order !== undefined ? Math.max(0, Math.floor(item.order)) : index,
    selection: item.selection && parseOrThrow(T3ModelSelectionSchema, item.selection, `${label}.selection`),
  };
}

function collectUniqueKeys(levels: readonly NormalizedRunLevel[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const { key } of levels) {
    if (keys.has(key)) {
      throwRunLevelIssue("runLevelMap", "levels", `Duplicate run level key "${key}"`, key);
    }
    keys.add(key);
  }
  return keys;
}

/** Saves the whole list of run levels at once. */
export class RunLevelSaveStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly levels: RunLevelStore,
    private readonly models: RunLevelModelStore,
    private readonly references: RunLevelReferenceStore,
  ) {}

  private resolveReplacement(removedKey: string, input: SaveRunLevelsInput, keptKeys: ReadonlySet<string>): string {
    const rawReplacement =
      nonEmptyTrimmed(input.replacementKeys?.[removedKey]) ?? nonEmptyTrimmed(input.defaultReplacementKey);
    if (!rawReplacement) {
      throwRunLevelIssue(
        "runLevel",
        "replacementKey",
        `Run level "${removedKey}" is still used by tasks or projects. Pass a replacementKey to reassign them before removing it.`,
        removedKey,
      );
    }
    const replacementKey = parseOrThrow(RunLevelKeySchema, rawReplacement, "saveRunLevels replacementKey");
    if (!keptKeys.has(replacementKey)) {
      throwRunLevelIssue(
        "runLevel",
        "replacementKey",
        `Replacement run level "${replacementKey}" is not in the saved run levels.`,
        replacementKey,
      );
    }
    return replacementKey;
  }

  private async removeLevels(
    removedKeys: readonly string[],
    keptKeys: ReadonlySet<string>,
    input: SaveRunLevelsInput,
    now: number,
  ): Promise<void> {
    if (removedKeys.length === 0) return;
    for (const removedKey of removedKeys) {
      const refs = await this.references.find([removedKey]);
      if (refs.taskIds.length === 0 && refs.projectIds.length === 0) continue;
      await this.references.reassign([removedKey], this.resolveReplacement(removedKey, input, keptKeys), now);
    }
    const { db, orgId } = this.scope;
    await db
      .delete(runLevelModels)
      .where(and(eq(runLevelModels.orgId, orgId), notInArray(runLevelModels.levelKey, [...keptKeys])));
    await db.delete(runLevels).where(and(eq(runLevels.orgId, orgId), notInArray(runLevels.key, [...keptKeys])));
  }

  private async saveModelBindings(
    bindings: NonNullable<SaveRunLevelsInput["models"]>,
    keptKeys: ReadonlySet<string>,
    now: number,
  ): Promise<void> {
    for (const { levelKey, hostId = null, selection } of bindings) {
      if (!keptKeys.has(levelKey.trim().toLowerCase())) {
        throw new NotFoundError("run_level", levelKey);
      }
      await this.models.setRunLevelModel({ levelKey, hostId, selection, now });
    }
  }

  /**
   * Replaces the organisation's ordered list of run levels and optional model bindings in one call (#BIT-185, #BIT-186).
   * If any previously existing level is removed and still referenced by tasks or projects in the organisation,
   * refuses unless `replacementKeys` (or `defaultReplacementKey`) maps it to a kept level.
   */
  async saveRunLevels(input: SaveRunLevelsInput): Promise<RunLevel[]> {
    const now = input.now ?? Date.now();
    if (input.levels.length === 0) {
      throwRunLevelIssue("runLevelMap", "levels", "An organisation must keep at least one run level.");
    }
    const levels = input.levels.map(normalizeRunLevel);
    const keptKeys = collectUniqueKeys(levels);

    const existingKeys = await this.levels.listKeys(now);
    const removedKeys = [...existingKeys].filter((key) => !keptKeys.has(key));
    await this.removeLevels(removedKeys, keptKeys, input, now);

    if (input.models !== undefined) {
      await this.scope.db.delete(runLevelModels).where(eq(runLevelModels.orgId, this.scope.orgId));
    }
    for (const { selection, ...level } of levels) {
      await this.levels.writeLevelRow(level, existingKeys.has(level.key), now);
      await this.models.saveDefaultModel(level.key, selection, now);
    }
    await this.saveModelBindings(input.models ?? [], keptKeys, now);

    return await this.levels.listRunLevels({ now });
  }
}
