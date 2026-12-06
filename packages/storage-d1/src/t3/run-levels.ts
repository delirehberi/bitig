import { and, eq } from "drizzle-orm";
import { type RunLevelRecord, runLevels } from "../schema";
import type { RunLevelModelStore } from "./run-level-models";
import type { RunLevelSeedStore } from "./run-level-seed";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed } from "./values";
import {
  NotFoundError,
  parseOrThrow,
  type RunLevel,
  RunLevelDescriptionSchema,
  RunLevelKeySchema,
  RunLevelLabelSchema,
  RunLevelSchema,
  sortRunLevels,
  type T3ModelSelection,
} from "@bitig/core";

export interface UpsertRunLevelInput {
  key: string;
  label: string;
  description: string;
  order?: number | undefined;
  selection?: T3ModelSelection | null | undefined;
  now?: number | undefined;
}

/** The stored columns of a run level that a caller sets. */
export type RunLevelRowInput = Pick<RunLevelRecord, "key" | "label" | "description" | "sortOrder">;

export interface ListRunLevelsOptions {
  hostId?: string | null | undefined;
  now?: number;
}

/** The organisation's ordered run levels (#BIT-185). */
export class RunLevelStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly levels: RunLevelSeedStore,
    private readonly models: RunLevelModelStore,
  ) {}

  /**
   * Lists the organisation's ordered run levels (#BIT-185).
   * Seeds `cheap`, `standard`, and `strong` (`DEFAULT_RUN_LEVELS`) when first read for an organisation.
   * When `hostId` is given, resolves each level's `selection` using the host-specific binding if
   * present, falling back to the default (`host_id IS NULL`) binding. When `hostId` is omitted or `null`,
   * uses the default (`host_id IS NULL`) binding.
   */
  async listRunLevels(options?: ListRunLevelsOptions): Promise<RunLevel[]> {
    const levelRows = await this.levels.ensureSeeded(options?.now);
    const selections = await this.models.selectionsForHost(nonEmptyTrimmed(options?.hostId));
    return sortRunLevels(
      levelRows.map((row) => {
        const selection = selections.get(row.key);
        return RunLevelSchema.parse({
          key: row.key,
          label: row.label,
          description: row.description,
          order: row.sortOrder,
          ...(selection ? { selection } : {}),
        });
      }),
    );
  }

  async getRunLevel(
    key: string,
    options?: ListRunLevelsOptions,
  ): Promise<RunLevel | undefined> {
    const normalizedKey = parseOrThrow(RunLevelKeySchema, key, "getRunLevel key");
    const levels = await this.listRunLevels(options);
    return levels.find((level) => level.key === normalizedKey);
  }

  async listKeys(now: number): Promise<ReadonlySet<string>> {
    return new Set((await this.levels.ensureSeeded(now)).map((row) => row.key));
  }

  /** Creates the level's row, or updates it when `exists` is true. */
  async writeLevelRow(level: RunLevelRowInput, exists: boolean, now: number): Promise<void> {
    const { key, label, description, sortOrder } = level;
    if (exists) {
      await this.scope.db
        .update(runLevels)
        .set({ label, description, sortOrder, updatedAt: now })
        .where(and(eq(runLevels.orgId, this.scope.orgId), eq(runLevels.key, key)));
      return;
    }
    await this.scope.db
      .insert(runLevels)
      .values({ orgId: this.scope.orgId, key, label, description, sortOrder, createdAt: now, updatedAt: now });
  }

  async upsertRunLevel(input: UpsertRunLevelInput): Promise<RunLevel> {
    const now = input.now ?? Date.now();
    const existingRows = await this.levels.ensureSeeded(now);
    const key = parseOrThrow(RunLevelKeySchema, input.key, "upsertRunLevel key");
    const label = parseOrThrow(RunLevelLabelSchema, input.label, "upsertRunLevel label");
    const description = parseOrThrow(
      RunLevelDescriptionSchema,
      input.description,
      "upsertRunLevel description",
    );
    const existing = existingRows.find((r) => r.key === key);
    const maxOrder = existingRows.reduce((max, r) => Math.max(max, r.sortOrder), -1);
    const sortOrder =
      input.order !== undefined
        ? Math.max(0, Math.floor(input.order))
        : (existing?.sortOrder ?? maxOrder + 1);

    await this.writeLevelRow({ key, label, description, sortOrder }, existing !== undefined, now);
    await this.models.saveDefaultModel(key, input.selection, now);

    const updated = await this.getRunLevel(key, { now });
    if (!updated) {
      throw new NotFoundError("run_level", key);
    }
    return updated;
  }
}
