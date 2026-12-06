import { and, eq, inArray } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import * as schema from "../schema";
import { organisations, projects, tasks } from "../schema";

const ORG_SLUG_ID_LENGTH = 12;

/** Resolves to `fallback` when the query's table does not exist yet. */
export async function ignoreMissingTable<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch (err) {
    const message =
      err instanceof Error
        ? `${err.message} ${err.cause instanceof Error ? err.cause.message : ""}`
        : String(err);
    if (message.includes("no such table")) {
      return fallback;
    }
    throw err;
  }
}

/** The database and organisation shared by the T3 sub-stores, with their access checks. */
export class T3StoreScope {
  readonly db: DrizzleD1Database<typeof schema>;
  readonly orgId: string;
  readonly explicitOrgScope: boolean;

  constructor(d1: D1Database, orgId?: string) {
    this.db = drizzle(d1, { schema });
    this.orgId = orgId ?? DEFAULT_ORGANISATION_ID;
    this.explicitOrgScope = orgId !== undefined;
  }

  async canAccessProject(projectId: string): Promise<boolean> {
    if (!this.explicitOrgScope) return true;
    const row = await this.db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.orgId, this.orgId))).get();
    return row !== undefined;
  }

  async canAccessTask(taskId: string): Promise<boolean> {
    if (!this.explicitOrgScope) return true;
    const row = await this.db.select({ projectId: tasks.projectId }).from(tasks)
      .where(eq(tasks.id, taskId)).get();
    return row !== undefined && this.canAccessProject(row.projectId);
  }

  /** Subquery for the IDs of the organisation's projects. */
  orgProjectIds() {
    return this.db.select({ id: projects.id }).from(projects).where(eq(projects.orgId, this.orgId));
  }

  /** Subquery for the IDs of the organisation's tasks. */
  orgTaskIds() {
    return this.db.select({ id: tasks.id }).from(tasks).where(inArray(tasks.projectId, this.orgProjectIds()));
  }

  /** Creates the organisation row when it is missing, so rows that reference it can be inserted. */
  async ensureOrganisation(now: number): Promise<void> {
    const orgRow = await ignoreMissingTable(
      this.db.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, this.orgId)).get(),
      undefined,
    );
    if (orgRow !== undefined) return;
    const isDefault = this.orgId === DEFAULT_ORGANISATION_ID;
    await ignoreMissingTable(
      this.db
        .insert(organisations)
        .values({
          id: this.orgId,
          name: isDefault ? "Default Organisation" : this.orgId,
          slug: isDefault ? "default" : `org-${this.orgId.slice(0, ORG_SLUG_ID_LENGTH)}`,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        })
        .onConflictDoNothing(),
      undefined,
    );
  }
}
