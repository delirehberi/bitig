import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import type {
  AgentRunState,
  PendingApproval,
  HierarchyMode,
  ProviderHistoryEntry,
  RunEndReason,
  T3WorkspaceStrategy,
  TaskActor,
} from "@bitig/core";
import { tasks } from "./tasks";

export const agentRuns = sqliteTable(
  "agent_runs",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    hostId: text("host_id"),
    t3ProjectId: text("t3_project_id").notNull(),
    threadId: text("thread_id").notNull(),
    link: text("link"),
    state: text("state").$type<AgentRunState>().notNull(),
    pauseRequested: integer("pause_requested", { mode: "boolean" }).notNull().default(false),
    controlRequestId: text("control_request_id"),
    controlLockedUntil: integer("control_locked_until").notNull().default(0),
    /** The approval the run waits on (#BIT-288), cleared by the person's answer or a relaunch. */
    awaitingApproval: text("awaiting_approval", { mode: "json" }).$type<PendingApproval>(),
    model: text("model"),
    providerInstanceId: text("provider_instance_id"),
    /** JSON array of `{ id, value }` model options chosen on the last switch (#BIT-119) or resolved at launch (#BIT-186). */
    modelOptions: text("model_options"),
    /** Where the run's model selection came from (#BIT-186). */
    modelSource: text("model_source"),
    /** The run level key that resolved the model selection (#BIT-186). */
    levelKey: text("level_key"),
    /** Reason a higher-precedence run level rule was skipped at launch (#BIT-186). */
    modelSkipReason: text("model_skip_reason"),
    workspaceStrategy: text("workspace_strategy").$type<T3WorkspaceStrategy>(),
    branch: text("branch"),
    headSha: text("head_sha"),
    diffStat: text("diff_stat"),
    pullRequestUrls: text("pull_request_urls"),
    /** On a child task's run: the umbrella task whose session started it (#BIT-141). */
    parentTaskId: text("parent_task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** On an umbrella task's run: the child task it waits on while `waiting_subagent` (#BIT-141). */
    waitingForTaskId: text("waiting_for_task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** Hierarchy semantics active when this run was launched (`legacy` vs `explicit`, #BIT-195). */
    hierarchyMode: text("hierarchy_mode").$type<HierarchyMode>(),
    /** Role template and template/override versions the run started with (#BIT-231). */
    roleId: text("role_id"),
    roleTemplateVersion: integer("role_template_version"),
    roleForkedFromVersion: integer("role_forked_from_version"),
    /** Wall-clock run duration from T3's start and completion timestamps (#BIT-163); NULL until the run completes. */
    elapsedMs: integer("elapsed_ms"),
    /** The latest T3 event the silent-run sweep saw, so silence survives a restart (BIT-393); NULL until checked. */
    lastActivityAt: integer("last_activity_at"),
    /** When the sweep confirmed the run silent (a successful T3 read showed it idle); NULL otherwise (BIT-393). */
    silentSince: integer("silent_since"),
    /** JSON `RunEndReason`: why the run ended or went quiet (#BIT-459); NULL while it works. */
    endReason: text("end_reason", { mode: "json" }).$type<RunEndReason>(),
    /** While `limited`: when Bitig next tries the run again (plan section 6, BIT-294). */
    resumeAt: integer("resume_at"),
    /** How many times the run has moved to another provider (BIT-294). */
    failoverAttempt: integer("failover_attempt").notNull().default(0),
    /** Consecutive transient failures without progress, for the loop guard (BIT-294). */
    transientFailures: integer("transient_failures").notNull().default(0),
    /** JSON array of `ProviderHistoryEntry`, one per provider the run has been on (BIT-294). */
    providerHistory: text("provider_history", { mode: "json" }).$type<ProviderHistoryEntry[]>(),
    startedBy: text("started_by").$type<TaskActor>(),
    startedAt: integer("started_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("agent_runs_task_id_idx").on(table.taskId),
    index("agent_runs_thread_id_idx").on(table.threadId),
    index("agent_runs_host_thread_idx").on(table.hostId, table.threadId),
    index("agent_runs_waiting_for_task_id_idx").on(table.waitingForTaskId),
  ],
);

export type AgentRunRecord = typeof agentRuns.$inferSelect;
export type InsertAgentRunRecord = typeof agentRuns.$inferInsert;
