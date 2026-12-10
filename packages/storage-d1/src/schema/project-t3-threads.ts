import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  DEFAULT_PROJECT_T3_THREAD_MODE,
  DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE,
  type AgentRunState,
  type ProjectT3ThreadMode,
  type ProjectProposal,
  type ProjectT3ThreadTitleSource,
  type ProjectT3TaskProposal,
  type T3WorkspaceStrategy,
  type TaskActor,
} from "@bitig/core";
import { projects } from "./projects";

/** T3 threads Bitig started for a project without a task (#BIT-127). */
export const projectT3Threads = sqliteTable(
  "project_t3_threads",
  {
    id: text("id").primaryKey(),
    /** Null for a conversation without a project (#BIT-277); `orgId` scopes it instead. */
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** Set only while `projectId` is null; otherwise the project's organisation applies. */
    orgId: text("org_id"),
    hostId: text("host_id"),
    t3ProjectId: text("t3_project_id").notNull(),
    threadId: text("thread_id").notNull(),
    title: text("title").notNull(),
    titleSource: text("title_source")
      .$type<ProjectT3ThreadTitleSource>()
      .notNull()
      .default(DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE),
    link: text("link"),
    state: text("state").$type<AgentRunState>().notNull(),
    model: text("model"),
    providerInstanceId: text("provider_instance_id"),
    /** JSON array of `{ id, value }` model options, as in `agent_runs.model_options`. */
    modelOptions: text("model_options"),
    workspaceStrategy: text("workspace_strategy").$type<T3WorkspaceStrategy>().notNull(),
    mode: text("mode").$type<ProjectT3ThreadMode>().notNull().default(DEFAULT_PROJECT_T3_THREAD_MODE),
    startedBy: text("started_by").$type<TaskActor>(),
    pinnedAt: integer("pinned_at"),
    archivedAt: integer("archived_at"),
    /** Distilled summary of the conversation (#BIT-276); null until a distillation is captured. */
    distillSummary: text("distill_summary"),
    /** Tasks proposed by the last distillation (#BIT-395). */
    taskProposal: text("task_proposal", { mode: "json" }).$type<ProjectT3TaskProposal>(),
    distilledAt: integer("distilled_at"),
    /** Set while a distill follow-up is waiting for the agent's reply (#BIT-276). */
    distillRequestedAt: integer("distill_requested_at"),
    /** Archive the conversation once its pending distillation is captured (#BIT-276). */
    distillArchiveRequested: integer("distill_archive_requested", { mode: "boolean" }),
    /** The project drafted from a conversation without one (#BIT-277). */
    projectProposal: text("project_proposal", { mode: "json" }).$type<ProjectProposal>(),
    /** Set while a project draft request is waiting for the agent's reply (#BIT-277). */
    proposalRequestedAt: integer("proposal_requested_at"),
    startedAt: integer("started_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("project_t3_threads_host_thread_idx").on(table.hostId, table.threadId),
    index("project_t3_threads_thread_id_idx").on(table.threadId),
    index("project_t3_threads_project_id_idx").on(table.projectId),
  ],
);

export type ProjectT3ThreadRecord = typeof projectT3Threads.$inferSelect;
