import { and, eq, inArray, sql } from "drizzle-orm";
import { type AgentRunRecord, agentRuns } from "../schema";
import { endReasonColumnFor } from "./agent-run-end-reason";
import { toAgentRun } from "./agent-run-row";
import type { T3ConnectionStore } from "./connections";
import type { T3StoreScope } from "./scope";
import { orNull, serializeModelOptions } from "./values";
import {
  type AgentRun,
  type AgentRunState,
  AgentRunUsageSchema,
  type HierarchyMode,
  NotFoundError,
  type RunSelectionSource,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  type T3RunUsageReadout,
  type T3WorkspaceStrategy,
  type TaskActor,
  toTimestamp,
} from "@bitig/core";

export interface SaveAgentRunInput {
  id: string;
  taskId: string;
  hostId?: string | undefined;
  t3ProjectId: string;
  threadId: string;
  link?: string | undefined;
  state: AgentRunState;
  model?: string | undefined;
  providerInstanceId?: string | undefined;
  modelOptions?: readonly T3ModelSelectionOption[] | undefined;
  modelSource?: RunSelectionSource | undefined;
  levelKey?: string | undefined;
  skippedReason?: string | undefined;
  workspaceStrategy?: T3WorkspaceStrategy | undefined;
  /** The umbrella task whose session started this run (#BIT-141); cleared when absent. */
  parentTaskId?: string | undefined;
  /** Hierarchy semantics active when this run was launched (`legacy` vs `explicit`, #BIT-195). */
  hierarchyMode?: HierarchyMode | undefined;
  /** The role template the task ran with, and the versions its content came from (#BIT-231). */
  roleId?: string | undefined;
  roleTemplateVersion?: number | undefined;
  roleForkedFromVersion?: number | undefined;
  startedBy?: TaskActor | undefined;
  startedAt: number;
  updatedAt: number;
}

export interface UpdateAgentRunStateInput {
  state: AgentRunState;
  threadId?: string | undefined;
  link?: string | undefined;
  now?: number;
}

/** The columns a launch writes on insert. */
function launchColumns(input: SaveAgentRunInput, hostId: string | undefined): Omit<AgentRunRecord, "taskId"> {
  return {
    pauseRequested: false,
    controlRequestId: null,
    controlLockedUntil: 0,
    awaitingApproval: null,
    branch: null,
    headSha: null,
    diffStat: null,
    pullRequestUrls: null,
    elapsedMs: null,
    lastActivityAt: null,
    silentSince: null,
    endReason: null,
    // A relaunch starts at the top of the provider order again (#BIT-297).
    resumeAt: null,
    failoverAttempt: 0,
    transientFailures: 0,
    providerHistory: null,
    id: input.id,
    hostId: orNull(hostId),
    t3ProjectId: input.t3ProjectId,
    threadId: input.threadId,
    link: orNull(input.link),
    state: input.state,
    model: orNull(input.model),
    providerInstanceId: orNull(input.providerInstanceId),
    modelOptions: serializeModelOptions(input.modelOptions),
    modelSource: orNull(input.modelSource),
    levelKey: orNull(input.levelKey),
    modelSkipReason: orNull(input.skippedReason),
    workspaceStrategy: orNull(input.workspaceStrategy),
    parentTaskId: orNull(input.parentTaskId),
    // A new launch never waits on a child yet; a relaunch drops any earlier wait.
    waitingForTaskId: null,
    hierarchyMode: orNull(input.hierarchyMode),
    roleId: orNull(input.roleId),
    roleTemplateVersion: orNull(input.roleTemplateVersion),
    roleForkedFromVersion: orNull(input.roleForkedFromVersion),
    startedBy: orNull(input.startedBy),
    startedAt: input.startedAt,
    updatedAt: input.updatedAt,
  };
}

/** Relaunch updates keep branch/worktree so a failed launch cannot erase them (#BIT-422). */
function relaunchColumns(
  columns: Omit<AgentRunRecord, "taskId">,
): Omit<AgentRunRecord, "taskId" | "branch" | "headSha" | "diffStat" | "pullRequestUrls"> {
  return {
    pauseRequested: columns.pauseRequested,
    controlRequestId: columns.controlRequestId,
    controlLockedUntil: columns.controlLockedUntil,
    awaitingApproval: columns.awaitingApproval,
    elapsedMs: columns.elapsedMs,
    lastActivityAt: columns.lastActivityAt,
    silentSince: columns.silentSince,
    endReason: columns.endReason,
    resumeAt: columns.resumeAt,
    failoverAttempt: columns.failoverAttempt,
    transientFailures: columns.transientFailures,
    providerHistory: columns.providerHistory,
    id: columns.id,
    hostId: columns.hostId,
    t3ProjectId: columns.t3ProjectId,
    threadId: columns.threadId,
    link: columns.link,
    state: columns.state,
    model: columns.model,
    providerInstanceId: columns.providerInstanceId,
    modelOptions: columns.modelOptions,
    modelSource: columns.modelSource,
    levelKey: columns.levelKey,
    modelSkipReason: columns.modelSkipReason,
    workspaceStrategy: columns.workspaceStrategy,
    parentTaskId: columns.parentTaskId,
    waitingForTaskId: columns.waitingForTaskId,
    hierarchyMode: columns.hierarchyMode,
    roleId: columns.roleId,
    roleTemplateVersion: columns.roleTemplateVersion,
    roleForkedFromVersion: columns.roleForkedFromVersion,
    startedBy: columns.startedBy,
    startedAt: columns.startedAt,
    updatedAt: columns.updatedAt,
  };
}

/** The T3 run of each task (`agent_runs`). */
export class AgentRunStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly connections: T3ConnectionStore,
  ) {}

  async listAgentRuns(): Promise<AgentRun[]> {
    if (!this.scope.explicitOrgScope) {
      const rows = await this.scope.db.select().from(agentRuns);
      return rows.map(toAgentRun);
    }
    const rows = await this.scope.db.select().from(agentRuns).where(inArray(agentRuns.taskId, this.scope.orgTaskIds()));
    return rows.map(toAgentRun);
  }

  async getAgentRunByTaskId(taskId: string): Promise<AgentRun | undefined> {
    if (!(await this.scope.canAccessTask(taskId))) return undefined;
    const rows = await this.scope.db.select().from(agentRuns).where(eq(agentRuns.taskId, taskId)).limit(1);
    const row = rows[0];
    return row ? toAgentRun(row) : undefined;
  }

  async saveAgentRun(input: SaveAgentRunInput): Promise<AgentRun> {
    if (!(await this.scope.canAccessTask(input.taskId))) throw new NotFoundError("task", input.taskId);
    const hostId = input.hostId ?? (await this.connections.getConnection())?.id;
    const columns = launchColumns(input, hostId);
    const record: AgentRunRecord = { taskId: input.taskId, ...columns };
    await this.scope.db
      .insert(agentRuns)
      .values(record)
      .onConflictDoUpdate({ target: agentRuns.taskId, set: relaunchColumns(columns) });
    const stored = await this.getAgentRunByTaskId(input.taskId);
    return stored ?? toAgentRun(record);
  }

  /**
   * Stores the elapsed time T3 reported for a completed run (#BIT-163). An absent value keeps the stored
   * one, so a later read without timing never erases it. Returns undefined when the run does not match
   * the task, run id, and thread id.
   */
  async updateAgentRunUsage(
    run: Pick<AgentRun, "taskId" | "id" | "threadId">,
    usage: T3RunUsageReadout,
    now = Date.now(),
  ): Promise<AgentRun | undefined> {
    const { elapsedMs } = AgentRunUsageSchema.parse(usage);
    const rows = await this.scope.db
      .update(agentRuns)
      .set({ elapsedMs, updatedAt: now })
      .where(and(eq(agentRuns.taskId, run.taskId), eq(agentRuns.id, run.id), eq(agentRuns.threadId, run.threadId)))
      .returning();
    return rows[0] ? toAgentRun(rows[0]) : undefined;
  }

  async updateAgentRunState(taskId: string, patch: UpdateAgentRunStateInput): Promise<AgentRun | undefined> {
    if (!(await this.scope.canAccessTask(taskId))) return undefined;
    const rows = await this.scope.db
      .update(agentRuns)
      .set({
        state: patch.state,
        ...(patch.threadId === undefined ? {} : { threadId: patch.threadId }),
        ...(patch.link === undefined ? {} : { link: patch.link }),
        ...endReasonColumnFor(patch.state),
        silentSince: null,
        updatedAt: patch.now ?? Date.now(),
      })
      .where(eq(agentRuns.taskId, taskId))
      .returning();
    return rows[0] ? toAgentRun(rows[0]) : undefined;
  }

  /**
   * Sets or clears the confirmed-silent marker for `run` (BIT-393). The sweep sets it only after a
   * successful live read showed the thread idle; any state write clears it. Clearing it also clears the
   * end reason the sweep stored with it (#BIT-459). Resolves to `undefined`
   * when the run does not match.
   */
  async setAgentRunSilentSince(
    run: Pick<AgentRun, "taskId" | "id">,
    silentSince: number | null,
  ): Promise<AgentRun | undefined> {
    const rows = await this.scope.db
      .update(agentRuns)
      .set(silentSince === null ? { silentSince, endReason: null } : { silentSince })
      .where(and(eq(agentRuns.taskId, run.taskId), eq(agentRuns.id, run.id)))
      .returning();
    return rows[0] ? toAgentRun(rows[0]) : undefined;
  }

  /**
   * Stores the latest T3 event time seen for the run (BIT-393). The stored time only moves forward, so an
   * older reading cannot make a run look silent again. Resolves to `undefined` when the run does not match.
   */
  async recordAgentRunActivity(run: Pick<AgentRun, "taskId" | "id">, at: number): Promise<AgentRun | undefined> {
    const rows = await this.scope.db
      .update(agentRuns)
      .set({ lastActivityAt: sql`max(coalesce(${agentRuns.lastActivityAt}, 0), ${at})` })
      .where(and(eq(agentRuns.taskId, run.taskId), eq(agentRuns.id, run.id)))
      .returning();
    return rows[0] ? toAgentRun(rows[0]) : undefined;
  }

  /**
   * Marks an umbrella task's run as `waiting_subagent` on `childTaskId` (#BIT-141).
   * Resolves to `undefined` when the task has no run.
   */
  async setAgentRunWaitingFor(
    taskId: string,
    patch: { childTaskId: string; now?: number },
  ): Promise<AgentRun | undefined> {
    const updatedAt = patch.now ?? Date.now();
    const rows = await this.scope.db
      .update(agentRuns)
      .set({
        state: "waiting_subagent",
        waitingForTaskId: patch.childTaskId,
        silentSince: null,
        endReason: null,
        updatedAt,
      })
      .where(eq(agentRuns.taskId, taskId))
      .returning();
    const row = rows[0];
    return row ? toAgentRun(row) : undefined;
  }

  /** The runs that wait on `childTaskId` (#BIT-141); normally at most one umbrella session. */
  async listAgentRunsWaitingFor(childTaskId: string): Promise<AgentRun[]> {
    const rows = await this.scope.db.select().from(agentRuns).where(eq(agentRuns.waitingForTaskId, childTaskId));
    return rows.map(toAgentRun);
  }

  /**
   * Stops `taskId`'s run from waiting on `childTaskId` and moves it to `state` in one conditional
   * update (#BIT-141). Only one caller can claim a wait, so concurrent completion and live-status
   * checks hand a child's result back to the umbrella session once. Resolves to `undefined` when
   * the run does not wait on that child (any more).
   */
  async claimAgentRunWaitingFor(
    taskId: string,
    childTaskId: string,
    patch: { state: AgentRunState; now?: number },
  ): Promise<AgentRun | undefined> {
    const updatedAt = patch.now ?? Date.now();
    const rows = await this.scope.db
      .update(agentRuns)
      .set({
        state: patch.state,
        waitingForTaskId: null,
        silentSince: null,
        ...endReasonColumnFor(patch.state),
        updatedAt,
      })
      .where(and(eq(agentRuns.taskId, taskId), eq(agentRuns.waitingForTaskId, childTaskId)))
      .returning();
    const row = rows[0];
    return row ? toAgentRun(row) : undefined;
  }

  /** Records the model a thread switched to (#BIT-119). Resolves to `undefined` when the task has no run. */
  async updateAgentRunModel(
    taskId: string,
    patch: { selection: T3ModelSelection; now?: number },
  ): Promise<AgentRun | undefined> {
    const existing = await this.getAgentRunByTaskId(taskId);
    if (!existing) {
      return undefined;
    }
    const updatedAt = patch.now ?? Date.now();
    const options = patch.selection.options ?? [];
    await this.scope.db
      .update(agentRuns)
      .set({
        model: patch.selection.model,
        providerInstanceId: patch.selection.providerInstanceId,
        modelOptions: options.length > 0 ? JSON.stringify(options) : null,
        modelSource: "explicit",
        levelKey: null,
        modelSkipReason: null,
        updatedAt,
      })
      .where(eq(agentRuns.taskId, taskId));
    const updated: AgentRun = {
      ...existing,
      model: patch.selection.model,
      providerInstanceId: patch.selection.providerInstanceId,
      modelSource: "explicit",
      updatedAt: toTimestamp(new Date(updatedAt)),
    };
    delete updated.levelKey;
    delete updated.skippedReason;
    if (options.length > 0) {
      updated.modelOptions = options.map((opt) => ({ ...opt }));
    } else {
      delete updated.modelOptions;
    }
    return updated;
  }
}
