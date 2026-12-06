import { and, asc, eq, isNull, type SQL } from "drizzle-orm";
import { type RunLevelModelRecord, runLevelModels } from "../schema";
import type { T3ConnectionStore } from "./connections";
import type { RunLevelSeedStore } from "./run-level-seed";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed } from "./values";
import {
  NotFoundError,
  parseOrThrow,
  RunLevelKeySchema,
  type RunLevelModelBinding,
  RunLevelModelBindingSchema,
  type T3ModelSelection,
  T3ModelSelectionSchema,
  toTimestamp,
} from "@bitig/core";

export interface SetRunLevelModelInput {
  levelKey: string;
  hostId?: string | null | undefined;
  selection: T3ModelSelection;
  now?: number | undefined;
}

export function toRunLevelSelection(row: RunLevelModelRecord): T3ModelSelection | undefined {
  const parsed = T3ModelSelectionSchema.safeParse({
    providerInstanceId: row.providerInstanceId,
    model: row.model,
    ...(row.options && row.options.length > 0 ? { options: row.options } : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

/** Model bindings of run levels, per host or as the default. */
export class RunLevelModelStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly connections: T3ConnectionStore,
    private readonly levels: RunLevelSeedStore,
  ) {}

  async listRunLevelModels(): Promise<RunLevelModelBinding[]> {
    await this.levels.ensureSeeded();
    const rows = await this.scope.db
      .select()
      .from(runLevelModels)
      .where(eq(runLevelModels.orgId, this.scope.orgId))
      .orderBy(asc(runLevelModels.levelKey), asc(runLevelModels.hostId));
    const bindings: RunLevelModelBinding[] = [];
    for (const row of rows) {
      const selection = toRunLevelSelection(row);
      if (!selection) continue;
      bindings.push(
        RunLevelModelBindingSchema.parse({
          levelKey: row.levelKey,
          hostId: row.hostId,
          selection,
          updatedAt: toTimestamp(new Date(row.updatedAt)),
        }),
      );
    }
    return bindings;
  }

  private bindingCondition(levelKey: string, hostId: string | null): SQL | undefined {
    return and(
      eq(runLevelModels.orgId, this.scope.orgId),
      eq(runLevelModels.levelKey, levelKey),
      hostId === null ? isNull(runLevelModels.hostId) : eq(runLevelModels.hostId, hostId),
    );
  }

  async setRunLevelModel(input: SetRunLevelModelInput): Promise<RunLevelModelBinding> {
    const now = input.now ?? Date.now();
    const levelKey = parseOrThrow(RunLevelKeySchema, input.levelKey, "setRunLevelModel levelKey");
    const selection = parseOrThrow(T3ModelSelectionSchema, input.selection, "setRunLevelModel selection");
    const hostId = nonEmptyTrimmed(input.hostId);

    const existingLevels = await this.levels.ensureSeeded(now);
    if (!existingLevels.some((l) => l.key === levelKey)) {
      throw new NotFoundError("run_level", levelKey);
    }
    if (hostId !== null && !(await this.connections.getConnection(hostId))) {
      throw new NotFoundError("t3_host", hostId);
    }

    const { providerInstanceId, model, options = [] } = selection;
    const columns = { providerInstanceId, model, options: options.length > 0 ? [...options] : null, updatedAt: now };
    const whereClause = this.bindingCondition(levelKey, hostId);
    const existing = await this.scope.db.select().from(runLevelModels).where(whereClause).get();
    if (existing) {
      await this.scope.db.update(runLevelModels).set(columns).where(whereClause);
    } else {
      await this.scope.db.insert(runLevelModels).values({ orgId: this.scope.orgId, levelKey, hostId, ...columns });
    }

    return RunLevelModelBindingSchema.parse({
      levelKey,
      hostId,
      selection,
      updatedAt: toTimestamp(new Date(now)),
    });
  }

  /** Writes a level's default binding: `null` removes it and `undefined` leaves it alone. */
  async saveDefaultModel(levelKey: string, selection: T3ModelSelection | null | undefined, now: number): Promise<void> {
    if (selection === undefined) return;
    if (selection === null) {
      await this.deleteRunLevelModel(levelKey, null);
      return;
    }
    await this.setRunLevelModel({ levelKey, hostId: null, selection, now });
  }

  async deleteRunLevelModel(levelKey: string, hostId?: string | null): Promise<boolean> {
    const normalizedKey = parseOrThrow(RunLevelKeySchema, levelKey, "deleteRunLevelModel levelKey");
    const deleted = await this.scope.db
      .delete(runLevelModels)
      .where(this.bindingCondition(normalizedKey, nonEmptyTrimmed(hostId)))
      .returning({ levelKey: runLevelModels.levelKey });
    return deleted.length > 0;
  }

  /** Each level's model on a host: the host's own binding when it has one, else the default binding. */
  async selectionsForHost(hostId: string | null): Promise<ReadonlyMap<string, T3ModelSelection>> {
    const rows = await this.scope.db
      .select()
      .from(runLevelModels)
      .where(eq(runLevelModels.orgId, this.scope.orgId));
    const defaults = new Map<string, T3ModelSelection>();
    const hostSelections = new Map<string, T3ModelSelection>();
    for (const row of rows) {
      const selection = toRunLevelSelection(row);
      if (!selection) continue;
      if (row.hostId === null) defaults.set(row.levelKey, selection);
      else if (row.hostId === hostId) hostSelections.set(row.levelKey, selection);
    }
    return new Map([...defaults, ...hostSelections]);
  }
}
