import { and, eq } from "drizzle-orm";
import { runLevelModels, runLevels } from "../schema";
import { throwRunLevelIssue } from "./run-level-issue";
import type { RunLevelReferenceStore } from "./run-level-references";
import type { RunLevelSeedStore } from "./run-level-seed";
import type { T3StoreScope } from "./scope";
import { parseOrThrow, RunLevelKeySchema } from "@bitig/core";

export interface DeleteRunLevelOptions {
  replacementKey?: string | null | undefined;
  now?: number;
}

function countLabel(count: number, noun: string): string[] {
  return count > 0 ? [`${String(count)} ${noun}${count === 1 ? "" : "s"}`] : [];
}

function parseReplacementKey(
  rawKey: string | null | undefined,
  deletedKey: string,
  existingKeys: ReadonlySet<string>,
): string | undefined {
  const trimmed = rawKey?.trim();
  if (!trimmed) return undefined;
  const replacementKey = parseOrThrow(RunLevelKeySchema, trimmed, "deleteRunLevel replacementKey");
  if (replacementKey === deletedKey) {
    throwRunLevelIssue(
      "runLevel",
      "replacementKey",
      `Replacement level "${replacementKey}" must be different from the deleted level "${deletedKey}".`,
      replacementKey,
    );
  }
  if (!existingKeys.has(replacementKey)) {
    throwRunLevelIssue(
      "runLevel",
      "replacementKey",
      `Replacement run level "${replacementKey}" does not exist in this organisation.`,
      replacementKey,
    );
  }
  return replacementKey;
}

/** Deletes run levels and moves what used them to another level. */
export class RunLevelDeleteStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly levels: RunLevelSeedStore,
    private readonly references: RunLevelReferenceStore,
  ) {}

  /** Moves tasks and projects off a level about to be deleted; refuses when they have nowhere to go. */
  private async releaseReferences(key: string, replacementKey: string | undefined, now: number): Promise<void> {
    const { taskIds, projectIds } = await this.references.find([key]);
    if (taskIds.length === 0 && projectIds.length === 0) return;
    if (!replacementKey) {
      const users = [...countLabel(taskIds.length, "task"), ...countLabel(projectIds.length, "project")];
      throwRunLevelIssue(
        "runLevel",
        "replacementKey",
        `Run level "${key}" is still used by ${users.join(" and ")}. Pass a replacementKey to reassign them before deleting.`,
        key,
      );
    }
    await this.references.reassign([key], replacementKey, now);
  }

  /**
   * Deletes a run level from the organisation (#BIT-185).
   * Refuses deletion when any task run profile or project default run level in the organisation
   * still uses `key`, unless `options.replacementKey` names another existing level in the organisation
   * (in which case those references are updated to `replacementKey`).
   */
  async deleteRunLevel(key: string, options: DeleteRunLevelOptions = {}): Promise<boolean> {
    const now = options.now ?? Date.now();
    const normalizedKey = parseOrThrow(RunLevelKeySchema, key, "deleteRunLevel key");
    const existingKeys = new Set((await this.levels.ensureSeeded(now)).map((r) => r.key));
    if (!existingKeys.has(normalizedKey)) {
      return false;
    }
    if (existingKeys.size <= 1) {
      throwRunLevelIssue("runLevel", "key", "An organisation must keep at least one run level.", normalizedKey);
    }
    const replacementKey = parseReplacementKey(options.replacementKey, normalizedKey, existingKeys);
    await this.releaseReferences(normalizedKey, replacementKey, now);

    const { db, orgId } = this.scope;
    await db
      .delete(runLevelModels)
      .where(and(eq(runLevelModels.orgId, orgId), eq(runLevelModels.levelKey, normalizedKey)));
    const deleted = await db
      .delete(runLevels)
      .where(and(eq(runLevels.orgId, orgId), eq(runLevels.key, normalizedKey)))
      .returning({ key: runLevels.key });
    return deleted.length > 0;
  }
}
