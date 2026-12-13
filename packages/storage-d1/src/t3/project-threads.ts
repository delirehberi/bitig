import { and, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { type ProjectT3ThreadRecord, projectT3Threads } from "../schema";
import type { T3ConnectionStore } from "./connections";
import { toProjectT3Thread } from "./project-thread-row";
import type { T3StoreScope } from "./scope";
import { omitUndefined, orNull, serializeModelOptions } from "./values";
import {
  type AgentRunState,
  DEFAULT_PROJECT_T3_THREAD_MODE,
  DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE,
  NotFoundError,
  type ProjectProposal,
  type ProjectT3Thread,
  type ProjectT3ThreadMode,
  type ProjectT3TaskProposal,
  type ProjectT3ThreadTitleSource,
  type T3ModelSelection,
  type T3WorkspaceStrategy,
  type TaskActor,
  toTimestamp,
  ValidationError,
} from "@bitig/core";

export interface SaveProjectT3ThreadInput {
  id: string;
  /** Null saves a conversation without a project (#BIT-277). */
  projectId: string | null;
  hostId?: string | undefined;
  t3ProjectId: string;
  threadId: string;
  title: string;
  titleSource?: ProjectT3ThreadTitleSource | undefined;
  link?: string | undefined;
  state: AgentRunState;
  selection?: T3ModelSelection | undefined;
  workspaceStrategy: T3WorkspaceStrategy;
  mode?: ProjectT3ThreadMode | undefined;
  startedBy?: TaskActor | undefined;
  pinnedAt?: number | null | undefined;
  archivedAt?: number | null | undefined;
  startedAt: number;
  updatedAt: number;
}

export interface UpdateProjectT3ThreadPatch {
  readonly hostId?: string | undefined;
  readonly title?: string | undefined;
  readonly titleSource?: ProjectT3ThreadTitleSource | undefined;
  readonly pinnedAt?: number | null | undefined;
  readonly archivedAt?: number | null | undefined;
  readonly distillSummary?: string | null | undefined;
  readonly taskProposal?: ProjectT3TaskProposal | undefined;
  readonly distilledAt?: number | null | undefined;
  readonly distillRequestedAt?: number | null | undefined;
  /** Applies the patch only while this Distill request is pending, so one reply is captured once. */
  readonly ifDistillRequestedAt?: number | undefined;
  readonly distillArchiveRequested?: boolean | undefined;
  readonly projectProposal?: ProjectProposal | undefined;
  readonly proposalRequestedAt?: number | null | undefined;
  readonly state?: AgentRunState | undefined;
  readonly link?: string | undefined;
  readonly updatedAt?: number | undefined;
}

export interface UpdateProjectThreadStateInput {
  state: AgentRunState;
  link?: string | undefined;
  archivedAt?: number | null | undefined;
  now?: number;
  hostId?: string | undefined;
}

export interface UpdateProjectThreadModelInput {
  selection: T3ModelSelection;
  now?: number;
  hostId?: string | undefined;
}

/** The thread's model columns, empty when it runs on the host's default model. */
function modelColumns(
  selection: T3ModelSelection | undefined,
): Pick<ProjectT3ThreadRecord, "model" | "providerInstanceId" | "modelOptions"> {
  return {
    model: orNull(selection?.model),
    providerInstanceId: orNull(selection?.providerInstanceId),
    modelOptions: serializeModelOptions(selection?.options),
  };
}

/** Project conversations, and conversations without a project (#BIT-277). */
export class ProjectThreadStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly connections: T3ConnectionStore,
  ) {}

  /** Conversations without a project that belong to this organisation (#BIT-277). */
  private globalThreadCondition(): SQL | undefined {
    return and(isNull(projectT3Threads.projectId), eq(projectT3Threads.orgId, this.scope.orgId));
  }

  /**
   * Project-level threads (#BIT-127, #BIT-273), pinned first then newest first. `projectId` selects one
   * project, `null` the conversations without a project (#BIT-277), and `undefined` both. Archived
   * threads are omitted by default and included when `options.includeArchived` is `true`.
   */
  async listProjectThreads(
    projectId?: string | null,
    options?: { readonly includeArchived?: boolean | undefined },
  ): Promise<ProjectT3Thread[]> {
    if (projectId && !(await this.scope.canAccessProject(projectId))) return [];
    const archivedFilter = options?.includeArchived ? undefined : isNull(projectT3Threads.archivedAt);
    let scope: SQL | undefined;
    if (projectId === null) {
      scope = this.globalThreadCondition();
    } else if (projectId !== undefined) {
      scope = eq(projectT3Threads.projectId, projectId);
    } else if (this.scope.explicitOrgScope) {
      scope = or(inArray(projectT3Threads.projectId, this.scope.orgProjectIds()), this.globalThreadCondition());
    }
    const rows = await this.scope.db
      .select()
      .from(projectT3Threads)
      .where(and(scope, archivedFilter))
      .orderBy(desc(projectT3Threads.pinnedAt), desc(projectT3Threads.startedAt), desc(projectT3Threads.id));
    return rows.map(toProjectT3Thread);
  }

  /**
   * The thread with this T3 thread ID in one project, or among the conversations without a project
   * when `projectId` is `null`; `undefined` when it belongs elsewhere.
   */
  async getProjectThread(
    projectId: string | null,
    threadId: string,
    hostId?: string,
  ): Promise<ProjectT3Thread | undefined> {
    if (projectId !== null && !(await this.scope.canAccessProject(projectId))) return undefined;
    const rows = await this.scope.db
      .select()
      .from(projectT3Threads)
      .where(
        and(
          projectId === null ? this.globalThreadCondition() : eq(projectT3Threads.projectId, projectId),
          eq(projectT3Threads.threadId, threadId),
          hostId === undefined ? undefined : eq(projectT3Threads.hostId, hostId),
        ),
      )
      .orderBy(desc(projectT3Threads.startedAt), desc(projectT3Threads.id))
      .limit(2);
    if (rows.length > 1) {
      throw new ValidationError("t3Thread", [
        {
          code: "custom",
          path: ["hostId"],
          message: "This thread ID exists on multiple hosts. Select its recorded host.",
        },
      ]);
    }
    const row = rows[0];
    return row ? toProjectT3Thread(row) : undefined;
  }

  /**
   * Links a conversation without a project to the project created from it (#BIT-277). Returns
   * `undefined` when it already has one, so two confirmations cannot both claim it.
   */
  async assignThreadProject(id: string, projectId: string, now: number): Promise<ProjectT3Thread | undefined> {
    if (!(await this.scope.canAccessProject(projectId))) throw new NotFoundError("project", projectId);
    const rows = await this.scope.db
      .update(projectT3Threads)
      .set({ projectId, orgId: null, projectProposal: null, proposalRequestedAt: null, updatedAt: now })
      .where(and(eq(projectT3Threads.id, id), this.globalThreadCondition()))
      .returning();
    const row = rows[0];
    return row ? toProjectT3Thread(row) : undefined;
  }

  async deleteProjectThread(projectId: string | null, threadId: string, hostId?: string): Promise<boolean> {
    const existing = await this.getProjectThread(projectId, threadId, hostId);
    if (!existing) return false;
    const deleted = await this.scope.db
      .delete(projectT3Threads)
      .where(eq(projectT3Threads.id, existing.id))
      .returning({ id: projectT3Threads.id });
    return deleted.length > 0;
  }

  async saveProjectThread(input: SaveProjectT3ThreadInput): Promise<ProjectT3Thread> {
    const { projectId } = input;
    if (projectId !== null && !(await this.scope.canAccessProject(projectId))) {
      throw new NotFoundError("project", projectId);
    }
    const hostId = input.hostId ?? (await this.connections.getConnection())?.id;
    const record: ProjectT3ThreadRecord = {
      id: input.id,
      projectId,
      orgId: projectId === null ? this.scope.orgId : null,
      hostId: orNull(hostId),
      t3ProjectId: input.t3ProjectId,
      threadId: input.threadId,
      title: input.title,
      titleSource: input.titleSource ?? DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE,
      link: orNull(input.link),
      state: input.state,
      ...modelColumns(input.selection),
      workspaceStrategy: input.workspaceStrategy,
      mode: input.mode ?? DEFAULT_PROJECT_T3_THREAD_MODE,
      startedBy: orNull(input.startedBy),
      pinnedAt: orNull(input.pinnedAt),
      archivedAt: orNull(input.archivedAt),
      distillSummary: null,
      taskProposal: null,
      distilledAt: null,
      distillRequestedAt: null,
      distillArchiveRequested: null,
      projectProposal: null,
      proposalRequestedAt: null,
      startedAt: input.startedAt,
      updatedAt: input.updatedAt,
    };
    await this.scope.db.insert(projectT3Threads).values(record);
    return toProjectT3Thread(record);
  }

  async updateProjectThread(
    projectId: string | null,
    threadId: string,
    patch: UpdateProjectT3ThreadPatch,
  ): Promise<ProjectT3Thread | undefined> {
    const existing = await this.getProjectThread(projectId, threadId, patch.hostId);
    if (!existing) {
      return undefined;
    }
    const updates: Partial<ProjectT3ThreadRecord> = omitUndefined({
      title: patch.title,
      titleSource: patch.titleSource,
      pinnedAt: patch.pinnedAt,
      archivedAt: patch.archivedAt,
      distillSummary: patch.distillSummary,
      taskProposal: patch.taskProposal,
      distilledAt: patch.distilledAt,
      distillRequestedAt: patch.distillRequestedAt,
      distillArchiveRequested: patch.distillArchiveRequested,
      projectProposal: patch.projectProposal,
      proposalRequestedAt: patch.proposalRequestedAt,
      state: patch.state,
      link: patch.link,
      updatedAt: patch.updatedAt,
    });
    if (Object.keys(updates).length === 0) {
      return existing;
    }
    const rows = await this.scope.db
      .update(projectT3Threads)
      .set(updates)
      .where(
        and(
          eq(projectT3Threads.id, existing.id),
          patch.ifDistillRequestedAt === undefined
            ? undefined
            : eq(projectT3Threads.distillRequestedAt, patch.ifDistillRequestedAt),
        ),
      )
      .returning();
    const row = rows[0];
    return row ? toProjectT3Thread(row) : undefined;
  }

  async updateProjectThreadState(
    projectId: string | null,
    threadId: string,
    patch: UpdateProjectThreadStateInput,
  ): Promise<ProjectT3Thread | undefined> {
    const { hostId, state, link, archivedAt, now = Date.now() } = patch;
    return this.updateProjectThread(projectId, threadId, { hostId, state, link, archivedAt, updatedAt: now });
  }

  async updateProjectThreadModel(
    projectId: string | null,
    threadId: string,
    patch: UpdateProjectThreadModelInput,
  ): Promise<ProjectT3Thread | undefined> {
    const existing = await this.getProjectThread(projectId, threadId, patch.hostId);
    if (!existing) {
      return undefined;
    }
    const updatedAt = patch.now ?? Date.now();
    const options = patch.selection.options ?? [];
    await this.scope.db
      .update(projectT3Threads)
      .set({
        model: patch.selection.model,
        providerInstanceId: patch.selection.providerInstanceId,
        modelOptions: serializeModelOptions(options),
        updatedAt,
      })
      .where(eq(projectT3Threads.id, existing.id));
    const updated: ProjectT3Thread = {
      ...existing,
      model: patch.selection.model,
      providerInstanceId: patch.selection.providerInstanceId,
      updatedAt: toTimestamp(new Date(updatedAt)),
    };
    if (options.length > 0) {
      updated.modelOptions = options.map((opt) => ({ ...opt }));
    } else {
      delete updated.modelOptions;
    }
    return updated;
  }
}
