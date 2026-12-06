import { asc, eq } from "drizzle-orm";
import { type RunLevelRecord, runLevels } from "../schema";
import type { T3StoreScope } from "./scope";
import { DEFAULT_RUN_LEVELS } from "@bitig/core";

/** Seeds an organisation's default run levels on first use. */
export class RunLevelSeedStore {
  constructor(private readonly scope: T3StoreScope) {}

  private async listRows(): Promise<RunLevelRecord[]> {
    return await this.scope.db
      .select()
      .from(runLevels)
      .where(eq(runLevels.orgId, this.scope.orgId))
      .orderBy(asc(runLevels.sortOrder), asc(runLevels.key));
  }

  /** The organisation's run levels, created from `DEFAULT_RUN_LEVELS` when it has none. */
  async ensureSeeded(now = Date.now()): Promise<RunLevelRecord[]> {
    const existing = await this.listRows();
    if (existing.length > 0) {
      return existing;
    }
    await this.scope.ensureOrganisation(now);
    for (const def of DEFAULT_RUN_LEVELS) {
      await this.scope.db
        .insert(runLevels)
        .values({
          orgId: this.scope.orgId,
          key: def.key,
          label: def.label,
          description: def.description,
          sortOrder: def.order,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
    return await this.listRows();
  }
}
