import { desc, eq } from "drizzle-orm";
import { type DecisionNoteRecord, projectDecisionNotes, t3IdeaWorkspaces } from "../schema";
import type { T3ConnectionStore } from "./connections";
import type { T3StoreScope } from "./scope";
import {
  NotFoundError,
  type T3IdeasWorkspace,
  T3IdeasWorkspaceSchema,
  toTimestamp,
  type UpsertT3IdeasWorkspaceInput,
} from "@bitig/core";

export interface SaveDecisionNoteInput {
  readonly id: string;
  readonly projectId: string;
  readonly sourceThreadId: string;
  readonly body: string;
  readonly createdAt: number;
} /** The ideas workspace and the decision notes used by planning conversations. */
export class T3PlanningStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly connections: T3ConnectionStore,
  ) {}

  async getIdeasWorkspace(): Promise<T3IdeasWorkspace | undefined> {
    const rows = await this.scope.db
      .select()
      .from(t3IdeaWorkspaces)
      .where(eq(t3IdeaWorkspaces.orgId, this.scope.orgId))
      .limit(1);
    const row = rows[0];
    if (!row) return undefined;
    return T3IdeasWorkspaceSchema.parse({
      hostId: row.hostId,
      t3ProjectId: row.t3ProjectId,
      t3ProjectTitle: row.t3ProjectTitle,
      updatedAt: toTimestamp(new Date(row.updatedAt)),
    });
  }

  async saveIdeasWorkspace(input: UpsertT3IdeasWorkspaceInput, now = Date.now()): Promise<T3IdeasWorkspace> {
    if (!(await this.connections.getConnection(input.hostId))) throw new NotFoundError("t3_host", input.hostId);
    const values = {
      hostId: input.hostId,
      t3ProjectId: input.t3ProjectId,
      t3ProjectTitle: input.t3ProjectTitle,
      updatedAt: now,
    };
    await this.scope.db
      .insert(t3IdeaWorkspaces)
      .values({ orgId: this.scope.orgId, ...values })
      .onConflictDoUpdate({ target: t3IdeaWorkspaces.orgId, set: values });
    return T3IdeasWorkspaceSchema.parse({ ...input, updatedAt: toTimestamp(new Date(now)) });
  }

  async deleteIdeasWorkspace(): Promise<void> {
    await this.scope.db.delete(t3IdeaWorkspaces).where(eq(t3IdeaWorkspaces.orgId, this.scope.orgId));
  }

  /** Appends a decision distilled from a conversation to the project's planning notes (#BIT-276). */
  async saveDecisionNote(input: SaveDecisionNoteInput): Promise<void> {
    if (!(await this.scope.canAccessProject(input.projectId))) throw new NotFoundError("project", input.projectId);
    await this.scope.db.insert(projectDecisionNotes).values(input);
  }

  /** The newest decision notes for a project, newest first (#BIT-276). */
  async listDecisionNotes(projectId: string, limit: number): Promise<DecisionNoteRecord[]> {
    if (!(await this.scope.canAccessProject(projectId))) return [];
    return this.scope.db
      .select()
      .from(projectDecisionNotes)
      .where(eq(projectDecisionNotes.projectId, projectId))
      .orderBy(desc(projectDecisionNotes.createdAt), desc(projectDecisionNotes.id))
      .limit(limit);
  }
}
