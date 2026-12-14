import { env } from "cloudflare:workers";
import migration from "../../migrations/0019_project_t3_threads.sql?raw";
import subagentMigration from "../../migrations/0021_agent_run_subagents.sql?raw";
import gitMigration from "../../migrations/0023_agent_run_git_metadata.sql?raw";
import requestMigration from "../../migrations/0024_t3_run_requests.sql?raw";
import multiHostMigration from "../../migrations/0025_multi_host_t3.sql?raw";
import workspaceRootMigration from "../../migrations/0026_project_mapping_workspace_root.sql?raw";
import runOrchestrationMigration from "../../migrations/0027_run_orchestration.sql?raw";
import hierarchyMigration from "../../migrations/0029_task_parent_id.sql?raw";
import usageMigration from "../../migrations/0031_agent_run_usage.sql?raw";
import runControlsMigration from "../../migrations/0034_run_controls.sql?raw";
import approvalGatesMigration from "../../migrations/0035_approval_gates.sql?raw";
import projectThreadModeMigration from "../../migrations/0037_project_t3_thread_mode.sql?raw";
import projectThreadManagementMigration from "../../migrations/0038_project_t3_thread_management.sql?raw";
import distillationMigration from "../../migrations/0040_project_thread_distillation.sql?raw";
import globalConversationsMigration from "../../migrations/0041_global_conversations.sql?raw";
import runRoleMigration from "../../migrations/0043_romantic_tarot.sql?raw";
import silentRunMigration from "../../migrations/0053_young_yellowjacket.sql?raw";
import taskProposalMigration from "../../migrations/0054_typical_random.sql?raw";
import endReasonMigration from "../../migrations/0059_old_the_initiative.sql?raw";
import { defaultIdGenerator } from "@bitig/core";
import { type SaveProjectT3ThreadInput } from "../t3-store";
import { AGENT_RUN_SETUP, THREAD_SETUP } from "./t3-store-schema";

export const PROJECT_ID = "01a14ecf-281e-7436-8c52-a524c5fabc2f";
export const OTHER_PROJECT_ID = "01a14ecf-281e-7436-8c52-a524c5fabc30";
export const STARTED_AT = Date.parse("2026-11-03T10:00:00.000Z");
export const LATER = Date.parse("2026-11-03T11:00:00.000Z");
export const PARENT_TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabd01";
export const CHILD_TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabd02";

export async function runStatements(statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await env.DB.prepare(statement).run();
  }
}

export async function applyMigrations(...migrations: readonly string[]): Promise<void> {
  const statements = migrations.flatMap((sql) => sql.split("--> statement-breakpoint"));
  await runStatements(statements.map((statement) => statement.trim()).filter(Boolean));
}

export function threadInput(overrides: Partial<SaveProjectT3ThreadInput> = {}): SaveProjectT3ThreadInput {
  return {
    id: defaultIdGenerator(),
    projectId: PROJECT_ID,
    hostId: "host-1",
    t3ProjectId: "t3-project",
    threadId: "thread-1",
    title: "Check environment",
    state: "working",
    workspaceStrategy: "root",
    startedBy: "you",
    startedAt: STARTED_AT,
    updatedAt: STARTED_AT,
    ...overrides,
  };
}

export async function setupProjectThreads(): Promise<void> {
  await runStatements(THREAD_SETUP);
  await applyMigrations(migration);
  await runStatements([
    "DROP INDEX IF EXISTS `project_t3_threads_thread_id_idx`",
    "ALTER TABLE `project_t3_threads` ADD `host_id` text",
    "CREATE UNIQUE INDEX `project_t3_threads_host_thread_idx` ON `project_t3_threads` (`host_id`, `thread_id`)",
    "CREATE INDEX `project_t3_threads_thread_id_idx` ON `project_t3_threads` (`thread_id`)",
  ]);
  await applyMigrations(
    projectThreadModeMigration,
    projectThreadManagementMigration,
    distillationMigration,
    globalConversationsMigration,
    taskProposalMigration,
  );
  await env.DB.prepare("INSERT INTO projects (id, name) VALUES (?, ?), (?, ?)")
    .bind(PROJECT_ID, "Bitig", OTHER_PROJECT_ID, "Other")
    .run();
}

/** The agent run schema as it stood before migration 0027. */
export async function applyPre0027Migrations(): Promise<void> {
  await runStatements(AGENT_RUN_SETUP);
  await applyMigrations(
    migration,
    subagentMigration,
    gitMigration,
    requestMigration,
    multiHostMigration,
    workspaceRootMigration,
  );
}

export async function applyRunOrchestrationMigrations(): Promise<void> {
  await applyMigrations(
    runOrchestrationMigration,
    hierarchyMigration,
    usageMigration,
    runControlsMigration,
    approvalGatesMigration,
    projectThreadModeMigration,
    projectThreadManagementMigration,
    distillationMigration,
    globalConversationsMigration,
    taskProposalMigration,
    runRoleMigration,
    silentRunMigration,
    endReasonMigration,
  );
}

export async function setupAgentRuns(): Promise<void> {
  await applyPre0027Migrations();
  await applyRunOrchestrationMigrations();
  await env.DB.prepare("INSERT INTO projects (id, name) VALUES (?, ?), (?, ?)")
    .bind(PROJECT_ID, "Bitig", OTHER_PROJECT_ID, "Other")
    .run();
  await env.DB.prepare("INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?), (?, ?, ?)")
    .bind(PARENT_TASK_ID, PROJECT_ID, "Umbrella", CHILD_TASK_ID, PROJECT_ID, "Child")
    .run();
}

export function runInput(
  taskId: string,
  threadId: string,
  { parentTaskId, hierarchyMode }: { parentTaskId?: string; hierarchyMode?: "legacy" | "explicit" } = {},
) {
  return {
    id: defaultIdGenerator(),
    taskId,
    hostId: "host-1",
    t3ProjectId: "t3-project",
    threadId,
    state: "working" as const,
    ...(parentTaskId ? { parentTaskId } : {}),
    ...(hierarchyMode ? { hierarchyMode } : {}),
    startedAt: STARTED_AT,
    updatedAt: STARTED_AT,
  };
}
