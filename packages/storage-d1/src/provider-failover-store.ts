import { and, asc, eq, gt, isNull, or } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
  DEFAULT_ORGANISATION_ID,
  buildDefaultProviderOrder,
  toTimestamp,
  type HostProviderInstance,
  type ModelLevelSource,
  type ModelLevelStatus,
  type ProviderHealthEntry,
  type ProviderHealthStatus,
  type ProviderHealthUntilSource,
  type T3ModelSelectionOption,
} from "@bitig/core";
import * as schema from "./schema";
import { hostProviderOrders, modelLevels, providerHealth, type ModelLevelRecord } from "./schema";

export type { ProviderHealthEntry } from "@bitig/core";

/** The `pool` value for a provider's default account pool; the column is never NULL. */
export const DEFAULT_PROVIDER_POOL = "";

/** `model_levels` has 10 columns and D1 binds at most 100 parameters per statement. */
const MODEL_LEVEL_ROWS_PER_INSERT = 9;

export interface RecordProviderHealthInput {
  hostId: string;
  providerInstanceId: string;
  /** Omit for the provider's default pool. */
  pool?: string | undefined;
  status: ProviderHealthStatus;
  untilSource: ProviderHealthUntilSource;
  reason?: string | null | undefined;
  /** Epoch milliseconds when the window ends. */
  until: number;
  /** Epoch milliseconds; also the time the row was written. */
  now: number;
}

export interface SetModelLevelInput {
  hostId: string;
  providerInstanceId: string;
  model: string;
  options?: T3ModelSelectionOption[] | null | undefined;
  levelKey: string;
  rank: number;
  status: ModelLevelStatus;
  source: ModelLevelSource;
  /** Epoch milliseconds. */
  now: number;
}

/** One row of a scope written by `replaceModelLevels`. */
export type ReplaceModelLevelEntry = Omit<SetModelLevelInput, "hostId" | "now">;

export interface ModelLevelEntry {
  /** NULL for an org-wide default that applies to every host without its own mapping. */
  hostId: string | null;
  providerInstanceId: string;
  model: string;
  options: T3ModelSelectionOption[] | null;
  levelKey: string;
  rank: number;
  status: ModelLevelStatus;
  source: ModelLevelSource;
}

function isoAt(epochMs: number): string {
  return toTimestamp(new Date(epochMs));
}

function toProviderHealthEntry(row: typeof providerHealth.$inferSelect): ProviderHealthEntry {
  return {
    hostId: row.hostId,
    providerInstanceId: row.providerInstanceId,
    pool: row.pool,
    status: row.status,
    since: isoAt(row.since),
    until: isoAt(row.until),
    untilSource: row.untilSource,
    reason: row.reason,
  };
}

function toModelLevelEntry(row: ModelLevelRecord): ModelLevelEntry {
  return {
    hostId: row.hostId,
    providerInstanceId: row.providerInstanceId,
    model: row.model,
    options: row.options ?? null,
    levelKey: row.levelKey,
    rank: row.rank,
    status: row.status,
    source: row.source,
  };
}

/**
 * Provider health, model levels and the failover order, scoped per organisation and host.
 * Failover decisions read these rows through this store (plan sections 3, 4 and 6).
 */
export class D1ProviderFailoverStore {
  private readonly db: DrizzleD1Database<typeof schema>;
  private readonly orgId: string;

  constructor(d1: D1Database, orgId: string = DEFAULT_ORGANISATION_ID) {
    this.db = drizzle(d1, { schema });
    this.orgId = orgId;
  }

  /** Replaces the health row for one provider scope on one host, so a fresh limit overwrites a stale one. */
  async recordProviderHealth(input: RecordProviderHealthInput): Promise<void> {
    const pool = input.pool ?? DEFAULT_PROVIDER_POOL;
    const scope = and(
      eq(providerHealth.orgId, this.orgId),
      eq(providerHealth.hostId, input.hostId),
      eq(providerHealth.providerInstanceId, input.providerInstanceId),
      eq(providerHealth.pool, pool),
    );
    await this.db.batch([
      this.db.delete(providerHealth).where(scope),
      this.db.insert(providerHealth).values({
        orgId: this.orgId,
        hostId: input.hostId,
        providerInstanceId: input.providerInstanceId,
        pool,
        status: input.status,
        since: input.now,
        until: input.until,
        untilSource: input.untilSource,
        reason: input.reason ?? null,
        updatedAt: input.now,
      }),
    ]);
  }

  /** Provider scopes on this host still inside their window at `now`. */
  async listActiveProviderHealth(hostId: string, now: number): Promise<ProviderHealthEntry[]> {
    const rows = await this.db
      .select()
      .from(providerHealth)
      .where(
        and(
          eq(providerHealth.orgId, this.orgId),
          eq(providerHealth.hostId, hostId),
          gt(providerHealth.until, now),
        ),
      )
      .orderBy(asc(providerHealth.providerInstanceId), asc(providerHealth.pool));
    return rows.map(toProviderHealthEntry);
  }

  /** Active provider health rows across every host in this organisation (#BIT-301). */
  async listAllActiveProviderHealth(now: number): Promise<ProviderHealthEntry[]> {
    const rows = await this.db
      .select()
      .from(providerHealth)
      .where(and(eq(providerHealth.orgId, this.orgId), gt(providerHealth.until, now)))
      .orderBy(
        asc(providerHealth.hostId),
        asc(providerHealth.providerInstanceId),
        asc(providerHealth.pool),
      );
    return rows.map(toProviderHealthEntry);
  }

  /**
   * Clears a provider's active health row(s) on one host (#BIT-301). Pass `pool` to clear one pool,
   * or omit it to clear every pool for that provider on the host.
   */
  async clearProviderHealth(
    hostId: string,
    providerInstanceId: string,
    pool?: string,
  ): Promise<boolean> {
    const whereClause =
      pool === undefined
        ? and(
            eq(providerHealth.orgId, this.orgId),
            eq(providerHealth.hostId, hostId),
            eq(providerHealth.providerInstanceId, providerInstanceId),
          )
        : and(
            eq(providerHealth.orgId, this.orgId),
            eq(providerHealth.hostId, hostId),
            eq(providerHealth.providerInstanceId, providerInstanceId),
            eq(providerHealth.pool, pool),
          );
    const deleted = await this.db
      .delete(providerHealth)
      .where(whereClause)
      .returning({ providerInstanceId: providerHealth.providerInstanceId });
    return deleted.length > 0;
  }

  /** Maps one model on one host to a level, replacing any earlier mapping of that model. */
  async setModelLevel(input: SetModelLevelInput): Promise<void> {
    await this.db
      .insert(modelLevels)
      .values({
        orgId: this.orgId,
        hostId: input.hostId,
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        options: input.options ?? null,
        levelKey: input.levelKey,
        rank: input.rank,
        status: input.status,
        source: input.source,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [modelLevels.orgId, modelLevels.hostId, modelLevels.providerInstanceId, modelLevels.model],
        set: {
          options: input.options ?? null,
          levelKey: input.levelKey,
          rank: input.rank,
          status: input.status,
          source: input.source,
          updatedAt: input.now,
        },
      });
  }

  /** The mappings of exactly one scope: a host, or the org-wide default when `hostId` is null. */
  async listModelLevelScope(hostId: string | null): Promise<ModelLevelEntry[]> {
    const rows = await this.db
      .select()
      .from(modelLevels)
      .where(and(eq(modelLevels.orgId, this.orgId), this.scopeOf(hostId)))
      .orderBy(asc(modelLevels.levelKey), asc(modelLevels.rank), asc(modelLevels.model));
    return rows.map(toModelLevelEntry);
  }

  /**
   * Replaces every mapping in one scope at once (BIT-296), so the Settings grid saves ranks, statuses
   * and removals together. The other scopes are left alone.
   */
  async replaceModelLevels(hostId: string | null, entries: readonly ReplaceModelLevelEntry[], now: number): Promise<void> {
    const rows = entries.map((entry) => ({
      orgId: this.orgId,
      hostId,
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: entry.options ?? null,
      levelKey: entry.levelKey,
      rank: entry.rank,
      status: entry.status,
      source: entry.source,
      updatedAt: now,
    }));
    const inserts = [];
    for (let start = 0; start < rows.length; start += MODEL_LEVEL_ROWS_PER_INSERT) {
      inserts.push(this.db.insert(modelLevels).values(rows.slice(start, start + MODEL_LEVEL_ROWS_PER_INSERT)));
    }
    await this.db.batch([
      this.db.delete(modelLevels).where(and(eq(modelLevels.orgId, this.orgId), this.scopeOf(hostId))),
      ...inserts,
    ]);
  }

  private scopeOf(hostId: string | null) {
    return hostId === null ? isNull(modelLevels.hostId) : eq(modelLevels.hostId, hostId);
  }

  /**
   * Model levels that apply to a host: its own mappings, plus org-wide defaults (NULL host) for any
   * model it does not map itself. A host row always wins over the default for the same model.
   */
  async listModelLevels(hostId: string): Promise<ModelLevelEntry[]> {
    const rows = await this.db
      .select()
      .from(modelLevels)
      .where(
        and(eq(modelLevels.orgId, this.orgId), or(eq(modelLevels.hostId, hostId), isNull(modelLevels.hostId))),
      )
      .orderBy(asc(modelLevels.providerInstanceId), asc(modelLevels.model));
    // Org-wide defaults go in first so the host's own rows overwrite them in the map.
    const ordered = [...rows].sort((left, right) => Number(left.hostId !== null) - Number(right.hostId !== null));
    const byModel = new Map<string, ModelLevelEntry>();
    for (const row of ordered) {
      byModel.set(`${row.providerInstanceId}\u0000${row.model}`, toModelLevelEntry(row));
    }
    return [...byModel.values()];
  }

  /**
   * The host's failover chain, first to last. With no saved order the default Claude → OpenAI → Gemini
   * chain is built from the host's own provider list.
   */
  async getHostProviderOrder(hostId: string, hostProviders: readonly HostProviderInstance[]): Promise<string[]> {
    const rows = await this.db
      .select()
      .from(hostProviderOrders)
      .where(and(eq(hostProviderOrders.orgId, this.orgId), eq(hostProviderOrders.hostId, hostId)))
      .orderBy(asc(hostProviderOrders.position));
    if (rows.length === 0) return buildDefaultProviderOrder(hostProviders);
    return rows.map((row) => row.providerInstanceId);
  }

  /** Replaces the host's chain. An empty list clears it, so the default chain applies again. */
  async saveHostProviderOrder(hostId: string, providerInstanceIds: readonly string[], now: number): Promise<void> {
    const scope = and(eq(hostProviderOrders.orgId, this.orgId), eq(hostProviderOrders.hostId, hostId));
    const clear = this.db.delete(hostProviderOrders).where(scope);
    if (providerInstanceIds.length === 0) {
      await clear;
      return;
    }
    await this.db.batch([
      clear,
      this.db.insert(hostProviderOrders).values(
        providerInstanceIds.map((providerInstanceId, position) => ({
          orgId: this.orgId,
          hostId,
          providerInstanceId,
          position,
          updatedAt: now,
        })),
      ),
    ]);
  }
}
