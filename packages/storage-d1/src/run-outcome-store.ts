import { and, eq, sql } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { RunEndState } from "@bitig/core";
import { roleTemplates } from "./org-role-schema";
import { runOutcomes } from "./run-outcome-schema";

export interface RecordRunOutcomeInput {
  readonly runId: string;
  readonly taskId: string;
  readonly roleId: string;
  readonly roleTemplateVersion: number | null;
  readonly labels: readonly string[];
  readonly outcome: RunEndState;
  readonly elapsedMs: number | null;
  /** Epoch milliseconds. */
  readonly endedAt: number;
}

export interface RoleVersionRunStats {
  readonly roleId: string;
  readonly slug: string;
  readonly roleTemplateVersion: number | null;
  readonly runs: number;
  readonly bounces: number;
  /** Mean over the runs that reported timing; null when none did. */
  readonly avgElapsedMs: number | null;
}

/** Per-run outcomes of one organisation (#BIT-241). Callers check task access before writing. */
export class D1RunOutcomeStore {
  private readonly db: DrizzleD1Database;

  constructor(
    d1: D1Database,
    private readonly orgId: string,
  ) {
    this.db = drizzle(d1);
  }

  /** Saves the ended run's outcome. A later summary of the same run refreshes it but keeps its bounce. */
  async record(input: RecordRunOutcomeInput): Promise<void> {
    const labels = [...input.labels];
    await this.db
      .insert(runOutcomes)
      .values({ ...input, labels, orgId: this.orgId })
      .onConflictDoUpdate({
        target: runOutcomes.runId,
        set: {
          roleId: input.roleId,
          roleTemplateVersion: input.roleTemplateVersion,
          labels,
          outcome: input.outcome,
          elapsedMs: input.elapsedMs,
          endedAt: input.endedAt,
        },
      });
  }

  /** Marks a run whose work a review handed back. Returns false when the run has no outcome yet. */
  async markBounced(runId: string, reason: string): Promise<boolean> {
    const updated = await this.db
      .update(runOutcomes)
      .set({ bounceReason: reason })
      .where(and(eq(runOutcomes.runId, runId), eq(runOutcomes.orgId, this.orgId)))
      .returning({ runId: runOutcomes.runId });
    return updated.length === 1;
  }

  /** Stats per role and role version, optionally only runs of tasks carrying `label`. */
  async statsByRoleVersion(label?: string): Promise<RoleVersionRunStats[]> {
    const labelMatch =
      label === undefined
        ? undefined
        : sql`EXISTS (SELECT 1 FROM json_each(${runOutcomes.labels}) WHERE json_each.value = ${label})`;
    return await this.db
      .select({
        roleId: runOutcomes.roleId,
        slug: roleTemplates.slug,
        roleTemplateVersion: runOutcomes.roleTemplateVersion,
        runs: sql<number>`count(*)`,
        bounces: sql<number>`count(${runOutcomes.bounceReason})`,
        avgElapsedMs: sql<number | null>`avg(${runOutcomes.elapsedMs})`,
      })
      .from(runOutcomes)
      .innerJoin(roleTemplates, eq(roleTemplates.id, runOutcomes.roleId))
      .where(and(eq(runOutcomes.orgId, this.orgId), labelMatch))
      .groupBy(runOutcomes.roleId, runOutcomes.roleTemplateVersion)
      .orderBy(roleTemplates.slug, runOutcomes.roleTemplateVersion);
  }
}
