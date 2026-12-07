import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AgentRun,
  Project,
  ProjectT3Thread,
  ProjectT3ThreadMessagesResponse,
  ProjectT3ThreadsResponse,
  RunLogPage,
  StopUmbrellaChildrenResponse,
  T3ConnectionStatus,
  T3HostConnectionStatus,
  T3ModelCapability,
  T3ProjectMapping,
  T3RemoteProject,
  T3RunsLiveResponse,
  T3TaskRunLiveResponse,
  Task,
  UmbrellaChildrenStatusResponse,
} from "@bitig/core";
import { createApp, type AppEnv } from "../src/index";
import { mcpRouter } from "../src/routes/mcp";
import { parseConfig } from "../src/config";
import {
  D1AccessTokenStore,
  D1OrganisationStore,
  D1ProviderFailoverStore,
  D1Storage,
  D1UserStore,
  T3D1Store,
} from "@bitig/storage-d1";
import { sha256Hex } from "../src/auth-crypto";
import { reportTaskT3GitMetadata } from "../src/t3/service";
import {
  DEFAULT_ORGANISATION_ID,
  InMemoryStorage,
  PROJECT_T3_CONTEXT_MAX_CHARS,
  defaultIdGenerator,
  extractProjectT3PlanningContext,
  stripProjectT3PromptHeader,
  type OrganisationRole,
} from "@bitig/core";
import { decryptT3Token, encryptT3Token } from "../src/t3/crypto";
import {
  HttpRunProfileRouter,
  buildAiRouterEndpointUrl,
  buildRouterRequest,
  isPrivateOrLoopbackHost,
  validateAiRouterBaseUrl,
} from "../src/t3/router";
import {
  T3McpClient,
  parsePendingBackgroundTasks,
  parseThreadGitMetadata,
  parseWorktreeCurrentBranch,
  resolveT3OAuthScope,
} from "../src/t3/client";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";

import roleTablesMigration from "../../../packages/storage-d1/migrations/0042_futuristic_darkhawk.sql?raw";
import handoffMigration from "../../../packages/storage-d1/migrations/0044_task_handoffs.sql?raw";

const BASE_URL = "https://bitig.test";
/** The largest `limit` T3's `t3_thread_list` accepts (#BIT-215). */
const T3_THREAD_LIST_MAX_LIMIT = 100;
const T3_ORIGIN = "https://t3.example.test";
const T3_MCP_URL = `${T3_ORIGIN}/mcp`;

const STATEMENTS = [
  "DROP TABLE IF EXISTS `feedback_entries`",
  "DROP TABLE IF EXISTS `feedback_forms`",
  "DROP TABLE IF EXISTS `agent_run_children`",
  "DROP TABLE IF EXISTS `project_run_settings`",
  "DROP TABLE IF EXISTS `task_run_profiles`",
  "DROP TABLE IF EXISTS `org_ai_router_settings`",
  "DROP TABLE IF EXISTS `run_level_models`",
  "DROP TABLE IF EXISTS `run_levels`",
  "DROP TABLE IF EXISTS `t3_run_requests`",
  "DROP TABLE IF EXISTS `project_decision_notes`",
  "DROP TABLE IF EXISTS `project_t3_threads`",
  "DROP TABLE IF EXISTS `t3_idea_workspaces`",
  "DROP TABLE IF EXISTS `run_milestones`",
  "DROP TABLE IF EXISTS `agent_runs`",
  "DROP TABLE IF EXISTS `t3_project_mappings`",
  "DROP TABLE IF EXISTS `t3_oauth_states`",
  "DROP TABLE IF EXISTS `t3_connections`",
  "DROP TABLE IF EXISTS `webhooks`",
  "DROP TABLE IF EXISTS `attachments`",
  "DROP TABLE IF EXISTS `checkpoints`",
  "DROP TABLE IF EXISTS `comments`",
  "DROP TABLE IF EXISTS `tasks`",
  "DROP TABLE IF EXISTS `projects`",
  `CREATE TABLE IF NOT EXISTS \`organisations\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`name\` text NOT NULL,
    \`slug\` text NOT NULL,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    \`deleted_at\` integer
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS `organisations_slug_unique` ON `organisations` (`slug`)",
  "INSERT OR IGNORE INTO `organisations` (`id`, `name`, `slug`, `created_at`, `updated_at`) VALUES ('01a10000-0000-7000-8000-000000000001', 'Default Organisation', 'default', 1791723553130, 1791723553130)",
  `CREATE TABLE \`projects\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`name\` text NOT NULL,
    \`description\` text DEFAULT '' NOT NULL,
    \`kind\` text DEFAULT 'hobby' NOT NULL,
    \`resources\` text,
    \`key\` text,
    \`archived\` integer,
    \`run_notification_level\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  `CREATE TABLE \`tasks\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text NOT NULL,
    \`title\` text NOT NULL,
    \`description\` text DEFAULT '' NOT NULL,
    \`status\` text DEFAULT 'todo' NOT NULL,
    \`is_public\` integer DEFAULT 0 NOT NULL,
    \`due_date\` text,
    \`priority\` text,
    \`labels\` text,
    \`order\` real,
    \`checklist\` text,
    \`needs_human\` text,
    \`pending_approval\` integer,
    \`depends_on\` text,
    \`run_notification_level\` text,
    \`source_thread_id\` text,
    \`role_id\` text,
    \`parent_id\` text,
    \`number\` integer,
    \`started_at\` integer,
    \`completed_at\` integer,
    \`created_by\` text,
    \`started_by\` text,
    \`completed_by\` text,
    \`updated_by\` text,
    \`activity\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `tasks_project_id_idx` ON `tasks` (`project_id`)",
  "CREATE INDEX `tasks_status_idx` ON `tasks` (`status`)",
  "CREATE INDEX `tasks_order_idx` ON `tasks` (`order`)",
  "CREATE UNIQUE INDEX `tasks_project_number_idx` ON `tasks` (`project_id`,`number`)",
  `CREATE TABLE \`comments\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text NOT NULL,
    \`body\` text NOT NULL,
    \`author_type\` text NOT NULL,
    \`author\` text,
    \`author_id\` text,
    \`author_avatar_url\` text,
    \`created_at\` integer NOT NULL,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `comments_task_id_idx` ON `comments` (`task_id`)",
  `CREATE TABLE \`attachments\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`mime_type\` text NOT NULL,
    \`size\` integer NOT NULL,
    \`created_at\` integer NOT NULL,
    \`created_by\` text,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `attachments_task_id_idx` ON `attachments` (`task_id`)",
  "CREATE TABLE `checkpoints` (`id` text PRIMARY KEY NOT NULL, `task_id` text NOT NULL, `step_index` integer NOT NULL, `status` text NOT NULL, `state_snapshot` text NOT NULL, `created_at` integer NOT NULL, `created_by` text, FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade)",
  "CREATE TABLE `run_milestones` (`id` text PRIMARY KEY NOT NULL, `task_id` text NOT NULL, `run_id` text NOT NULL, `key` text NOT NULL, `detail` text NOT NULL, `run_started_at` integer NOT NULL, `run_model` text, `created_at` integer NOT NULL, `updated_at` integer NOT NULL, FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade)",
  "CREATE UNIQUE INDEX `run_milestones_run_key_idx` ON `run_milestones` (`run_id`,`key`)",
  "CREATE UNIQUE INDEX `checkpoints_task_step_idx` ON `checkpoints` (`task_id`,`step_index`)",
  `CREATE TABLE \`webhooks\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`provider\` text DEFAULT 'generic' NOT NULL,
    \`token\` text NOT NULL,
    \`enabled\` integer DEFAULT 1 NOT NULL,
    \`mapping\` text,
    \`default_priority\` text,
    \`default_labels\` text,
    \`trigger_count\` integer DEFAULT 0 NOT NULL,
    \`last_triggered_at\` integer,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `webhooks_project_id_idx` ON `webhooks` (`project_id`)",
  "CREATE UNIQUE INDEX `webhooks_token_idx` ON `webhooks` (`token`)",
  `CREATE TABLE \`t3_connections\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`label\` text,
    \`kind\` text DEFAULT 'user' NOT NULL,
    \`projects_root\` text DEFAULT '~/www' NOT NULL,
    \`mcp_url\` text NOT NULL,
    \`issuer\` text NOT NULL,
    \`client_id\` text NOT NULL,
    \`encrypted_access_token\` text NOT NULL,
    \`token_iv\` text NOT NULL,
    \`scope\` text NOT NULL,
    \`expires_at\` integer NOT NULL,
    \`connected_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    \`max_parallel_runs\` integer
  )`,
  "CREATE INDEX `t3_connections_org_id_idx` ON `t3_connections` (`org_id`)",
  "CREATE UNIQUE INDEX `t3_connections_org_mcp_url_unique` ON `t3_connections` (`org_id`, `mcp_url`)",
  `CREATE TABLE \`t3_oauth_states\` (
    \`state\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`host_id\` text,
    \`label\` text,
    \`kind\` text DEFAULT 'user' NOT NULL,
    \`projects_root\` text DEFAULT '~/www' NOT NULL,
    \`mcp_url\` text NOT NULL,
    \`issuer\` text NOT NULL,
    \`token_endpoint\` text NOT NULL,
    \`client_id\` text NOT NULL,
    \`code_verifier\` text NOT NULL,
    \`redirect_uri\` text NOT NULL,
    \`created_at\` integer NOT NULL,
    \`expires_at\` integer NOT NULL
  )`,
  `CREATE TABLE \`t3_project_mappings\` (
    \`project_id\` text PRIMARY KEY NOT NULL,
    \`host_id\` text,
    \`t3_project_id\` text NOT NULL,
    \`t3_project_title\` text NOT NULL,
    \`workspace_root\` text,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `t3_project_mappings_host_id_idx` ON `t3_project_mappings` (`host_id`)",
  `CREATE TABLE \`agent_runs\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text NOT NULL,
    \`host_id\` text,
    \`t3_project_id\` text NOT NULL,
    \`thread_id\` text NOT NULL,
    \`link\` text,
    \`state\` text NOT NULL,
    \`model\` text,
    \`provider_instance_id\` text,
    \`model_options\` text,
    \`model_source\` text,
    \`level_key\` text,
    \`model_skip_reason\` text,
    \`branch\` text,
    \`head_sha\` text,
    \`diff_stat\` text,
    \`pull_request_urls\` text,
    \`workspace_strategy\` text,
    \`parent_task_id\` text,
    \`waiting_for_task_id\` text,
    \`hierarchy_mode\` text,
    \`role_id\` text,
    \`role_template_version\` integer,
    \`role_forked_from_version\` integer,
    \`elapsed_ms\` integer,
    \`resume_at\` integer,
    \`failover_attempt\` integer DEFAULT 0 NOT NULL,
    \`pause_requested\` integer DEFAULT 0 NOT NULL,
    \`control_request_id\` text,
    \`control_locked_until\` integer DEFAULT 0 NOT NULL,
    \`awaiting_approval\` text,
    \`transient_failures\` integer DEFAULT 0 NOT NULL,
    \`provider_history\` text,
    \`started_by\` text,
    \`started_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE UNIQUE INDEX `agent_runs_task_id_idx` ON `agent_runs` (`task_id`)",
  "CREATE INDEX `agent_runs_host_id_idx` ON `agent_runs` (`host_id`)",
  "CREATE INDEX `agent_runs_thread_id_idx` ON `agent_runs` (`thread_id`)",
  "CREATE INDEX `agent_runs_waiting_for_task_id_idx` ON `agent_runs` (`waiting_for_task_id`)",
  `CREATE TABLE \`t3_run_requests\` (
    \`sequence\` integer PRIMARY KEY AUTOINCREMENT,
    \`id\` text NOT NULL UNIQUE,
    \`org_id\` text NOT NULL,
    \`task_id\` text NOT NULL REFERENCES \`tasks\` (\`id\`) ON DELETE CASCADE,
    \`host_id\` text,
    \`kind\` text NOT NULL,
    \`payload\` text NOT NULL,
    \`state\` text NOT NULL DEFAULT 'queued',
    \`claim_token\` text,
    \`lease_until\` integer,
    \`attempted\` integer NOT NULL DEFAULT 0,
    \`created_at\` integer NOT NULL
  )`,
  "CREATE INDEX `t3_run_requests_pending_idx` ON `t3_run_requests` (`org_id`, `task_id`, `state`, `sequence`)",
  `CREATE TABLE \`project_t3_threads\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text,
    \`org_id\` text,
    \`host_id\` text,
    \`t3_project_id\` text NOT NULL,
    \`thread_id\` text NOT NULL,
    \`title\` text NOT NULL,
    \`title_source\` text DEFAULT 'auto' NOT NULL,
    \`link\` text,
    \`state\` text NOT NULL,
    \`model\` text,
    \`provider_instance_id\` text,
    \`model_options\` text,
    \`workspace_strategy\` text NOT NULL,
    \`mode\` text DEFAULT 'work' NOT NULL,
    \`started_by\` text,
    \`pinned_at\` integer,
    \`archived_at\` integer,
    \`distill_summary\` text,
    \`distilled_at\` integer,
    \`distill_requested_at\` integer,
    \`distill_archive_requested\` integer,
    \`project_proposal\` text,
    \`proposal_requested_at\` integer,
    \`started_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE TABLE `t3_idea_workspaces` (`org_id` text PRIMARY KEY NOT NULL, `host_id` text NOT NULL, `t3_project_id` text NOT NULL, `t3_project_title` text NOT NULL, `updated_at` integer NOT NULL)",
  "CREATE UNIQUE INDEX `project_t3_threads_host_thread_idx` ON `project_t3_threads` (`host_id`, `thread_id`)",
  "CREATE INDEX `project_t3_threads_project_id_idx` ON `project_t3_threads` (`project_id`)",
  "CREATE INDEX `project_t3_threads_host_id_idx` ON `project_t3_threads` (`host_id`)",
  `CREATE TABLE \`project_decision_notes\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text NOT NULL,
    \`source_thread_id\` text NOT NULL,
    \`body\` text NOT NULL,
    \`created_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `project_decision_notes_project_id_idx` ON `project_decision_notes` (`project_id`, `created_at`)",
  `CREATE TABLE \`run_levels\` (
    \`org_id\` text NOT NULL REFERENCES \`organisations\` (\`id\`) ON DELETE CASCADE,
    \`key\` text NOT NULL,
    \`label\` text NOT NULL,
    \`description\` text NOT NULL,
    \`sort_order\` integer NOT NULL,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  "CREATE UNIQUE INDEX `run_levels_org_key_unique` ON `run_levels` (`org_id`, `key`)",
  "CREATE INDEX `run_levels_org_sort_idx` ON `run_levels` (`org_id`, `sort_order`)",
  `CREATE TABLE \`run_level_models\` (
    \`org_id\` text NOT NULL REFERENCES \`organisations\` (\`id\`) ON DELETE CASCADE,
    \`level_key\` text NOT NULL,
    \`host_id\` text,
    \`provider_instance_id\` text NOT NULL,
    \`model\` text NOT NULL,
    \`options\` text,
    \`updated_at\` integer NOT NULL
  )`,
  "CREATE UNIQUE INDEX `run_level_models_org_level_host_unique` ON `run_level_models` (`org_id`, `level_key`, `host_id`)",
  "CREATE UNIQUE INDEX `run_level_models_org_level_default_unique` ON `run_level_models` (`org_id`, `level_key`) WHERE `host_id` IS NULL",
  `CREATE TABLE \`org_ai_router_settings\` (
    \`org_id\` text PRIMARY KEY NOT NULL REFERENCES \`organisations\` (\`id\`) ON DELETE CASCADE,
    \`base_url\` text NOT NULL,
    \`model\` text NOT NULL,
    \`api_style\` text DEFAULT 'cloudflare-run' NOT NULL,
    \`encrypted_api_token\` text,
    \`token_iv\` text,
    \`token_last4\` text,
    \`enabled\` integer DEFAULT 0 NOT NULL,
    \`updated_by\` text,
    \`updated_at\` integer NOT NULL
  )`,
  `CREATE TABLE \`task_run_profiles\` (
    \`task_id\` text PRIMARY KEY NOT NULL REFERENCES \`tasks\` (\`id\`) ON DELETE CASCADE,
    \`level_key\` text,
    \`provider_instance_id\` text,
    \`model\` text,
    \`options\` text,
    \`touches\` text,
    \`parallel_safe\` integer,
    \`source\` text NOT NULL,
    \`reason\` text,
    \`confidence\` real,
    \`updated_by\` text,
    \`updated_at\` integer NOT NULL
  )`,
  `CREATE TABLE \`project_run_settings\` (
    \`project_id\` text PRIMARY KEY NOT NULL REFERENCES \`projects\` (\`id\`) ON DELETE CASCADE,
    \`default_run_level\` text,
    \`serial_paths\` text,
    \`max_parallel_children\` integer DEFAULT 3 NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  `CREATE TABLE \`agent_run_children\` (
    \`parent_task_id\` text NOT NULL REFERENCES \`tasks\` (\`id\`) ON DELETE CASCADE,
    \`child_task_id\` text NOT NULL REFERENCES \`tasks\` (\`id\`) ON DELETE CASCADE,
    \`state\` text NOT NULL,
    \`branch\` text,
    \`head_sha\` text,
    \`merged_at\` integer,
    \`merged_sha\` text,
    \`started_at\` integer NOT NULL,
    \`finished_at\` integer
  )`,
  "CREATE UNIQUE INDEX `agent_run_children_parent_child_unique` ON `agent_run_children` (`parent_task_id`, `child_task_id`)",
  "CREATE INDEX `agent_run_children_parent_task_id_idx` ON `agent_run_children` (`parent_task_id`)",
  "CREATE INDEX `agent_run_children_child_task_id_idx` ON `agent_run_children` (`child_task_id`)",
  `CREATE TABLE \`feedback_forms\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL REFERENCES \`organisations\` (\`id\`) ON DELETE CASCADE,
    \`project_id\` text NOT NULL REFERENCES \`projects\` (\`id\`) ON DELETE CASCADE,
    \`public_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`title\` text NOT NULL,
    \`intro\` text DEFAULT '' NOT NULL,
    \`enabled\` integer DEFAULT 1 NOT NULL,
    \`fields\` text NOT NULL,
    \`allowed_origins\` text NOT NULL,
    \`turnstile\` integer DEFAULT 1 NOT NULL,
    \`default_labels\` text,
    \`default_priority\` text,
    \`thank_you_text\` text DEFAULT 'Thank you for your feedback.' NOT NULL,
    \`accent_color\` text,
    \`banned_words\` text,
    \`submission_count\` integer DEFAULT 0 NOT NULL,
    \`last_submitted_at\` integer,
    \`created_by\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  "CREATE UNIQUE INDEX `feedback_forms_public_id_unique` ON `feedback_forms` (`public_id`)",
  "CREATE INDEX `feedback_forms_org_id_idx` ON `feedback_forms` (`org_id`)",
  "CREATE INDEX `feedback_forms_project_id_idx` ON `feedback_forms` (`project_id`)",
  `CREATE TABLE \`feedback_entries\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text REFERENCES \`tasks\` (\`id\`) ON DELETE SET NULL,
    \`form_id\` text NOT NULL REFERENCES \`feedback_forms\` (\`id\`) ON DELETE CASCADE,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL REFERENCES \`organisations\` (\`id\`) ON DELETE CASCADE,
    \`project_id\` text NOT NULL REFERENCES \`projects\` (\`id\`) ON DELETE CASCADE,
    \`outcome\` text DEFAULT 'pending' NOT NULL,
    \`category\` text,
    \`submitter_email\` text,
    \`submitter_name\` text,
    \`page_url\` text,
    \`ip_hash\` text,
    \`body_hash\` text,
    \`user_agent\` text,
    \`spam_score\` integer DEFAULT 0 NOT NULL,
    \`reviewed_by\` text,
    \`reviewed_at\` integer,
    \`created_at\` integer NOT NULL
  )`,
  "CREATE INDEX `feedback_entries_form_outcome_idx` ON `feedback_entries` (`form_id`, `outcome`)",
  "CREATE INDEX `feedback_entries_task_id_idx` ON `feedback_entries` (`task_id`)",
  "CREATE INDEX `feedback_entries_duplicate_idx` ON `feedback_entries` (`form_id`, `ip_hash`, `body_hash`, `created_at`)",
];

interface RecordedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

interface MockT3ServerState {
  gitMetadata?: Record<string, unknown>;
  worktreeRefs?: Record<string, unknown>[];
  toolErrors?: Record<string, string>;
  expiresInSeconds: number;
  failMcpConnection: boolean;
  threadStatus: string;
  pendingRequestCount: number;
  pendingRequestIds: string[];
  pendingQuestions: {
    id: string;
    header?: string;
    question: string;
    options?: { label: string; description?: string }[];
  }[];
  recentRunStatus: string;
  /** Start/completion timestamps on the latest run in `t3_thread_read` (#BIT-163). */
  recentRunTiming?: { startedAt?: string; completedAt?: string };
  /** Completed runs `t3_thread_read` lists before the latest one (#BIT-336). */
  earlierRunCount?: number;
  activeRunId: string | null;
  /** Optional `pendingBackgroundTasks` returned by `t3_thread_read` (#BIT-280). */
  pendingBackgroundTasks?: unknown;
  threadModelSelection: Record<string, unknown>;
  threadList: Record<string, unknown>[];
  /** Thread ID the next `t3_thread_launch` returns; defaults to `thread-abc-123`. */
  launchThreadId?: string;
  /** Optional FIFO queue of thread IDs returned by consecutive `t3_thread_launch` calls (#BIT-189). */
  launchThreadIds?: string[];
  /** Environment segment of launch web links, `<origin>/<environmentId>/<threadId>` (#BIT-219). */
  launchEnvironmentId?: string;
  /** Raw `items` returned by `t3_thread_read` (#BIT-131). */
  threadItems?: unknown[];
  /** Override `hasMore` on `t3_thread_read` (#BIT-131). */
  threadHasMore?: boolean;
  /**
   * Registered T3 projects for host folder tests (#BIT-148). When set, `t3_project_list` pages
   * through them (`limit`/`cursor`), `t3_project_create` appends and `t3_project_delete` removes.
   */
  remoteProjects?: { id: string; title: string; workspaceRoot: string }[];
  /** `scopes_supported` in the protected-resource metadata; defaults to `["mcp:tools"]`. */
  resourceScopes?: unknown;
  /** Optional origin override for multi-host tests (#BIT-147); defaults to `T3_ORIGIN`. */
  origin?: string;
  /** Optional bearer token override for multi-host tests (#BIT-147). */
  accessToken?: string;
  /** Optional dynamic client_id override for multi-host tests (#BIT-147). */
  clientId?: string;
  toolCalls: RecordedToolCall[];
}

function createMockT3Fetch(state: MockT3ServerState): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    const origin = state.origin ?? T3_ORIGIN;
    const mcpUrl = `${origin}/mcp`;
    const expectedToken = state.accessToken ?? "t3-secret-bearer-token-value";
    const clientId = state.clientId ?? "t3-client-test-1";

    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Promise.resolve(
        Response.json({
          resource: mcpUrl,
          authorization_servers: [origin],
          scopes_supported: state.resourceScopes ?? ["mcp:tools"],
        }),
      );
    }

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return Promise.resolve(
        Response.json({
          issuer: origin,
          authorization_endpoint: `${origin}/oauth/mcp/authorize`,
          token_endpoint: `${origin}/oauth/mcp/token`,
          registration_endpoint: `${origin}/oauth/mcp/register`,
          code_challenge_methods_supported: ["S256"],
        }),
      );
    }

    if (url.pathname === "/oauth/mcp/register" && req.method === "POST") {
      return Promise.resolve(
        Response.json(
          {
            client_id: clientId,
            client_name: "Bitig",
          },
          { status: 201 },
        ),
      );
    }

    if (url.pathname === "/oauth/mcp/token" && req.method === "POST") {
      return Promise.resolve(
        Response.json({
          access_token: expectedToken,
          token_type: "Bearer",
          expires_in: state.expiresInSeconds,
          scope: "mcp:tools",
        }),
      );
    }

    if (url.pathname === "/mcp") {
      if (state.failMcpConnection) {
        return Promise.reject(new Error("Simulated T3 host unreachable"));
      }
      const authHeader = req.headers.get("authorization");
      if (authHeader !== `Bearer ${expectedToken}`) {
        return Promise.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
      }
      if (req.method === "GET") {
        return Promise.resolve(new Response(null, { status: 405 }));
      }
      if (req.method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (req.method === "POST") {
        return req.json().then((rawBody: unknown) => {
          const body = rawBody as {
            id?: string | number;
            method?: string;
            params?: { name?: string; arguments?: Record<string, unknown> };
          };
          const headers = { "mcp-session-id": "mock-t3-session" };
          if (body.method === "initialize") {
            return Response.json(
              {
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  protocolVersion: "2025-06-18",
                  capabilities: { tools: {} },
                  serverInfo: { name: "t3-code-mock", version: "0.1.6" },
                },
              },
              { headers },
            );
          }
          if (body.method === "notifications/initialized") {
            return new Response(null, { status: 202, headers });
          }
          if (body.method === "tools/call") {
            const toolName = body.params?.name ?? "";
            const toolArgs = body.params?.arguments ?? {};
            state.toolCalls.push({ name: toolName, arguments: toolArgs });
            const toolError = state.toolErrors?.[toolName];
            if (toolError) {
              return Response.json({
                jsonrpc: "2.0", id: body.id,
                result: { isError: true, content: [{ type: "text", text: toolError }] },
              }, { headers });
            }

            let payload: Record<string, unknown> = {};
            const remoteProjects = state.remoteProjects;
            if (toolName === "t3_project_list" && remoteProjects) {
              const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : 50;
              const cursor = typeof toolArgs.cursor === "number" ? toolArgs.cursor : 0;
              const next = cursor + limit;
              payload = {
                projects: remoteProjects.slice(cursor, next),
                nextCursor: next < remoteProjects.length ? next : null,
              };
            } else if (toolName === "t3_project_create" && remoteProjects) {
              const created = {
                id: `t3-proj-${String(remoteProjects.length + 1)}`,
                title: String(toolArgs.title),
                workspaceRoot: String(toolArgs.workspaceRoot),
              };
              remoteProjects.push(created);
              payload = { project: created };
            } else if (toolName === "t3_project_delete" && remoteProjects) {
              const index = remoteProjects.findIndex((project) => project.id === toolArgs.projectId);
              if (index >= 0) remoteProjects.splice(index, 1);
              payload = { ok: true };
            } else if (toolName === "t3_project_list") {
              payload = {
                projects: [
                  {
                    id: "t3-proj-bitig",
                    title: "bitig",
                    displayName: "Bitig Workspace",
                    workspaceRoot: "/home/delirehberi/www/bitig",
                  },
                ],
              };
            } else if (toolName === "orchestrator_capabilities") {
              payload = {
                providers: [
                  {
                    providerInstanceId: "prov-claude",
                    driverKind: "claude",
                    displayName: "Claude Code",
                    canRunChildTask: true,
                    models: [
                      {
                        id: "claude-opus-4-7",
                        label: "Claude Opus 4.7",
                        options: [
                          { id: "effort", values: ["low", "medium", "high"], default: "medium" },
                          { id: "fastMode", values: [false, true] },
                        ],
                      },
                    ],
                  },
                  {
                    providerInstanceId: "prov-codex",
                    driverKind: "codex",
                    displayName: "Codex",
                    canRunChildTask: true,
                    models: [
                      {
                        id: "gpt-6-sol",
                        options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
                      },
                    ],
                  },
                  {
                    providerInstanceId: "prov-disabled",
                    driverKind: "cursor",
                    displayName: "Cursor",
                    canRunChildTask: false,
                    models: [{ id: "cursor-model", label: "Cursor Model" }],
                  },
                ],
              };
            } else if (toolName === "t3_thread_launch") {
              const launchedId = state.launchThreadIds?.shift() ?? state.launchThreadId ?? "thread-abc-123";
              payload = {
                threadId: launchedId,
                link: state.launchEnvironmentId
                  ? `${origin}/${state.launchEnvironmentId}/${encodeURIComponent(launchedId)}`
                  : `${origin}/threads/${launchedId}`,
              };
            } else if (toolName === "t3_thread_list") {
              // Like T3: `statuses` filters the threads, then `limit` caps the page (#BIT-218).
              const statuses = Array.isArray(toolArgs.statuses) ? (toolArgs.statuses as unknown[]) : undefined;
              const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : undefined;
              // T3's schema caps `limit` at 100 and rejects larger values (#BIT-215).
              if (limit !== undefined && (limit < 1 || limit > T3_THREAD_LIST_MAX_LIMIT)) {
                return Response.json({
                  jsonrpc: "2.0", id: body.id,
                  result: {
                    isError: true,
                    content: [{ type: "text", text: `limit must be 1..${String(T3_THREAD_LIST_MAX_LIMIT)}` }],
                  },
                }, { headers });
              }
              const matching = state.threadList.filter((thread) => !statuses || statuses.includes(thread.status));
              payload = {
                threads: limit === undefined ? matching : matching.slice(0, limit),
              };
            } else if (toolName === "t3_thread_read") {
              const rawItems = state.threadItems ?? [];
              const viewFiltered =
                toolArgs.view === "messages"
                  ? rawItems.filter((item) => {
                      if (!item || typeof item !== "object") return true;
                      const itemType = (item as Record<string, unknown>).type;
                      return itemType !== "error" && itemType !== "system_notice";
                    })
                  : rawItems;
              const afterPos =
                typeof toolArgs.afterPosition === "number" ? toolArgs.afterPosition : undefined;
              const filteredItems =
                afterPos === undefined
                  ? viewFiltered
                  : viewFiltered.filter((item) => {
                      if (!item || typeof item !== "object") return true;
                      const pos = (item as Record<string, unknown>).position;
                      return typeof pos === "number" ? pos > afterPos : true;
                    });
              let lastPos: number | null = null;
              for (const item of filteredItems) {
                if (item && typeof item === "object") {
                  const pos = (item as Record<string, unknown>).position;
                  if (typeof pos === "number") {
                    lastPos = pos;
                  }
                }
              }
              // A thread the test lists reads with its listed live state; other threads use the shared state (#BIT-218).
              const listedThread = state.threadList.find((thread) => thread.threadId === toolArgs.threadId);
              const pendingBackgroundTasks =
                listedThread && "pendingBackgroundTasks" in listedThread
                  ? listedThread.pendingBackgroundTasks
                  : state.pendingBackgroundTasks;
              payload = {
                thread: {
                  ...state.gitMetadata,
                  id: "thread-abc-123",
                  status: typeof listedThread?.status === "string" ? listedThread.status : state.threadStatus,
                  pendingRequestCount:
                    typeof listedThread?.pendingRequestCount === "number"
                      ? listedThread.pendingRequestCount
                      : state.pendingRequestCount,
                  activeRunId: listedThread && "activeRunId" in listedThread ? listedThread.activeRunId : state.activeRunId,
                  ...(pendingBackgroundTasks !== undefined ? { pendingBackgroundTasks } : {}),
                  itemCount: rawItems.length,
                },
                recentRuns: [
                  { status: state.recentRunStatus, ...(state.recentRunTiming ?? {}) },
                  ...Array.from({ length: state.earlierRunCount ?? 0 }, () => ({ status: "completed" })),
                ],
                items: filteredItems,
                nextPosition: lastPos,
                hasMore: state.threadHasMore ?? false,
              };
            } else if (toolName === "t3_worktree_list") {
              payload = {
                refs: state.worktreeRefs ?? [],
              };
            } else if (toolName === "t3_pending_request") {
              if (toolArgs.action === "list") {
                const listed =
                  typeof toolArgs.threadId === "string"
                    ? state.threadList.find((t) => (t.threadId ?? t.id) === toolArgs.threadId)
                    : undefined;
                const requestIds =
                  listed && typeof listed.pendingRequestCount === "number" && listed.pendingRequestCount === 0
                    ? []
                    : state.pendingRequestIds;
                payload = { requestIds };
              } else if (toolArgs.action === "read") {
                payload = {
                  requestId: toolArgs.requestId,
                  questions: state.pendingQuestions,
                };
              } else if (toolArgs.action === "respond") {
                payload = { ok: true };
              }
            } else if (toolName === "t3_thread_send") {
              payload = { ok: true };
            } else if (toolName === "t3_thread_interrupt") {
              payload = { ok: true };
            } else if (toolName === "t3_thread_organize") {
              payload = { ok: true };
            } else if (toolName === "t3_thread_configure") {
              if (toolArgs.modelSelection && typeof toolArgs.modelSelection === "object") {
                state.threadModelSelection = toolArgs.modelSelection as Record<string, unknown>;
              }
              payload = {
                threadId: toolArgs.threadId,
                modelSelection: state.threadModelSelection,
                runtimeMode: "auto",
                interactionMode: "default",
              };
            }

            return Response.json(
              {
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  structuredContent: payload,
                  content: [{ type: "text", text: JSON.stringify(payload) }],
                },
              },
              { headers },
            );
          }

          return Response.json({ jsonrpc: "2.0", id: body.id, result: {} }, { headers });
        });
      }
    }

    return Promise.resolve(new Response("Not Found", { status: 404 }));
  };
}

let t3TestIpCounter = 0;
function uniqueTestIp(): string {
  t3TestIpCounter += 1;
  return `10.0.${String(Math.floor(t3TestIpCounter / 254))}.${String((t3TestIpCounter % 254) + 1)}`;
}

describe("T3 Code integration (BIT-107, BIT-108, BIT-109)", () => {
  let mockState: MockT3ServerState;
  let app: ReturnType<typeof createApp>;
  let testClientIp = "10.0.0.1";

  beforeEach(async () => {
    testClientIp = uniqueTestIp();
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
    await env.DB.prepare("DROP TABLE IF EXISTS task_handoffs").run();
    await env.DB.prepare(handoffMigration).run();
    mockState = {
      expiresInSeconds: 30 * 24 * 60 * 60,
      failMcpConnection: false,
      threadStatus: "running",
      pendingRequestCount: 0,
      pendingRequestIds: [],
      pendingQuestions: [],
      recentRunStatus: "running",
      activeRunId: null,
      threadModelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
      threadList: [],
      toolCalls: [],
    };
    app = createApp({ t3Fetch: createMockT3Fetch(mockState) });
  });

  function request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", TEST_AUTH_HEADER);
    }
    if (!headers.has("cf-connecting-ip")) {
      headers.set("cf-connecting-ip", testClientIp);
    }
    return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, env));
  }

  it("refuses Git metadata reports from a viewer before writing the run store", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Viewer" });
    const task = await storage.saveTask({ projectId: project.id, title: "Viewer run" });
    const viewerApp = new Hono<AppEnv>();
    viewerApp.use("*", async (c, next) => {
      c.set("storage", storage);
      c.set("orgRole", "viewer");
      c.set("config", parseConfig(env));
      await next();
    });
    viewerApp.route("/mcp", mcpRouter);
    const response = await viewerApp.request(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report_t3_git_metadata", arguments: { taskId: task.id, runId: defaultIdGenerator(), threadId: "thread-1", metadata: { branch: "forbidden" } } } }),
    }, env);
    expect(await response.text()).toContain("editor role required");
    expect(await new T3D1Store(env.DB).getAgentRunByTaskId(task.id)).toBeUndefined();
  });

  it("parses documented host metadata and current worktree branch without treating invalid or missing values as empty", () => {
    const url = "https://github.com/example/repo/pull/1";
    expect(parseThreadGitMetadata(null)).toEqual({});
    expect(parseThreadGitMetadata({})).toEqual({});
    expect(parseThreadGitMetadata({ branch: null, pullRequests: [] })).toEqual({ branch: null, pullRequestUrls: [] });
    expect(parseThreadGitMetadata({ branch: "feature", pullRequests: [{ url }, { url }] })).toEqual({ branch: "feature", pullRequestUrls: [url] });
    expect(parseThreadGitMetadata({ linkedPullRequest: { url } })).toEqual({ pullRequestUrls: [url] });
    expect(parseThreadGitMetadata({ branch: 2, pullRequests: [{ url: "javascript:alert(1)" }] })).toEqual({});
    expect(parseThreadGitMetadata({ pullRequests: [null] })).toEqual({});
    expect(parseThreadGitMetadata({ pullRequests: null, linkedPullRequest: null })).toEqual({});
    expect(parseWorktreeCurrentBranch(null)).toBeUndefined();
    expect(parseWorktreeCurrentBranch({ refs: [{ name: "origin/master", current: true, isRemote: true }, { name: "master", current: true, isRemote: false }] })).toBe("master");
    expect(parseWorktreeCurrentBranch({ refs: [{ name: "feature", current: false, isRemote: false }] })).toBeUndefined();
  });

  it("reports metadata through authenticated MCP (with or without runId) and refreshes branch/PRs including root-checkout worktree fallback", async () => {
    await connectT3Host();
    const project = await (await request("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Git metadata", key: "GIT" }) })).json<Project>();
    const task = await (await request("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: project.id, title: "Git metadata" }) })).json<Task>();
    const store = new T3D1Store(env.DB);
    const run = await store.saveAgentRun({ id: defaultIdGenerator(), taskId: task.id, t3ProjectId: "t3-project", threadId: "thread-abc-123", state: "working", startedAt: Date.now(), updatedAt: Date.now() });
    const metadata = { branch: "feature/bit-162", headSha: "a".repeat(40), diffStat: { filesChanged: 2, insertions: 5, deletions: 1 }, pullRequestUrls: ["https://github.com/example/repo/pull/1"] };
    async function report(overrides: Record<string, unknown> = {}) {
      const response = await app.request(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: { Authorization: TEST_MCP_AUTH_HEADER, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report_t3_git_metadata", arguments: { taskId: task.id, runId: run.id, threadId: run.threadId, metadata, ...overrides } } }),
      }, env);
      expect(response.status).toBe(200);
      const raw = await response.text();
      const line = raw.split("\n").find((item) => item.startsWith("data: "));
      return JSON.parse(line ? line.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { type: string; text: string }[] };
        error?: unknown;
      };
    }
    expect((await report()).result?.isError).not.toBe(true);
    expect(await store.getAgentRunByTaskId(task.id)).toMatchObject(metadata);
    // Reporting with runId alone (omitting threadId, as instructed in buildT3LaunchPrompt) succeeds across initial, follow-up, and completed turns (#BIT-194)
    expect((await report({ threadId: undefined, metadata: { branch: "feature/run-id-only" } })).result?.isError).not.toBe(true);
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/run-id-only");
    // A follow-up 0/0/0 diffStat report on a later turn preserves the non-zero diffStat from earlier in the run
    expect((await report({ threadId: undefined, metadata: { diffStat: { filesChanged: 0, insertions: 0, deletions: 0 } } })).result?.isError).not.toBe(true);
    expect(await store.getAgentRunByTaskId(task.id)).toMatchObject({ ...metadata, branch: "feature/run-id-only" });
    // Reporting without runId still matches taskId + threadId (supports pre-existing threads)
    expect((await report({ runId: undefined, metadata: { branch: "feature/no-run-id" } })).result?.isError).not.toBe(true);
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/no-run-id");
    await expect(reportTaskT3GitMetadata({ store, storage: new D1Storage({ db: env.DB, orgId: defaultIdGenerator() }), encryptionKey: TEST_T3_ENCRYPTION_KEY }, { taskId: task.id, runId: run.id, threadId: run.threadId, metadata: { branch: "foreign" } })).rejects.toThrow();
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/no-run-id");
    // Actionable diagnostics when neither runId nor threadId is passed, or when threadId/runId mismatches (#BIT-194)
    const missingBoth = await report({ runId: undefined, threadId: undefined });
    expect(missingBoth.result?.isError).toBe(true);
    expect(missingBoth.result?.content?.[0]?.text).toContain("Pass at least one of runId");
    const staleThreadWithMatchingRun = await report({ threadId: "stale" });
    expect(staleThreadWithMatchingRun.result?.isError).toBe(true);
    expect(staleThreadWithMatchingRun.result?.content?.[0]?.text).toContain('threadId: threadId "stale" does not match this task\'s T3 thread');
    expect(staleThreadWithMatchingRun.result?.content?.[0]?.text).toContain("Omit threadId when passing runId");
    const staleRun = await report({ runId: defaultIdGenerator(), threadId: undefined });
    expect(staleRun.result?.isError).toBe(true);
    expect(staleRun.result?.content?.[0]?.text).toContain("does not match the current run for this task");
    const staleThreadOnly = await report({ runId: undefined, threadId: "stale" });
    expect(staleThreadOnly.result?.isError).toBe(true);
    expect(staleThreadOnly.result?.content?.[0]?.text).toContain('threadId: threadId "stale" does not match the current T3 thread');
    expect((await report({ taskId: defaultIdGenerator() })).result?.isError).toBe(true);
    const noRunTask = await (await request("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: project.id, title: "Task without run" }) })).json<Task>();
    const noRunReport = await report({ taskId: noRunTask.id, threadId: undefined });
    expect(noRunReport.result?.isError).toBe(true);
    expect(noRunReport.result?.content?.[0]?.text).toContain("taskId: This task has no recorded T3 run");
    // Reporting git metadata still succeeds after the task is moved to done (e.g. follow-up turn or post-complete report, #BIT-194)
    expect((await request(`/api/tasks/${task.id}/complete`, { method: "POST" })).status).toBe(200);
    expect((await report({ threadId: undefined, metadata: { branch: "feature/after-complete" } })).result?.isError).not.toBe(true);
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/after-complete");
    const invalid = await report({ metadata: { pullRequestUrls: ["javascript:alert(1)"] } });
    expect(Boolean(invalid.error) || invalid.result?.isError).toBe(true);
    mockState.gitMetadata = { branch: "renamed", pullRequests: [{ url: "https://github.com/example/repo/pull/2" }] };
    const live = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(live.run).toMatchObject({ ...metadata, branch: "renamed", pullRequestUrls: ["https://github.com/example/repo/pull/2"], state: "working" });
    expect(await store.getAgentRunByTaskId(task.id)).toEqual(live.run);
    // When t3_thread_read returns branch: null (e.g. root checkout), t3_worktree_list resolves the checked-out branch
    mockState.gitMetadata = { branch: null, pullRequests: [] };
    mockState.worktreeRefs = [{ name: "master", current: true, isRemote: false }];
    const rootBranchLive = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(rootBranchLive.run?.branch).toBe("master");
    expect(rootBranchLive.run?.pullRequestUrls).toEqual([]);
    mockState.worktreeRefs = [];
    mockState.gitMetadata = {};
    const missing = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(missing.run).toEqual(rootBranchLive.run);
    mockState.gitMetadata = { branch: null, pullRequests: [] };
    const cleared = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(cleared.run?.branch).toBeUndefined();
    expect(cleared.run?.pullRequestUrls).toEqual([]);
    mockState.failMcpConnection = true;
    const offline = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(offline.run).toMatchObject({ state: "offline", headSha: metadata.headSha, diffStat: metadata.diffStat });
  });

  async function connectT3Host(): Promise<void> {
    const startRes = await request("/api/t3/oauth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
    });
    expect(startRes.status).toBe(200);
    const { state } = await startRes.json<{ authorizationUrl: string; state: string }>();

    // Top-level OAuth redirect from T3 does NOT carry Bitig auth headers or session cookies
    const callbackRes = await app.request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
      { method: "GET" },
      env,
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get("location")).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=user`);
  }

  it("encrypts and decrypts T3 tokens with AES-256-GCM and a fresh IV", async () => {
    const first = await encryptT3Token("secret-token-123", TEST_T3_ENCRYPTION_KEY);
    const second = await encryptT3Token("secret-token-123", TEST_T3_ENCRYPTION_KEY);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(await decryptT3Token(first, TEST_T3_ENCRYPTION_KEY)).toBe("secret-token-123");
    expect(await decryptT3Token(second, TEST_T3_ENCRYPTION_KEY)).toBe("secret-token-123");
  });

  it("completes the OAuth PKCE flow, encrypts the token in D1, warns when <5 days left, and disconnects", async () => {
    mockState.expiresInSeconds = 3 * 24 * 60 * 60; // 3 days -> expiringSoon: true
    await connectT3Host();

    // Verify raw D1 row does not contain the plaintext token
    const rawRow = await env.DB.prepare(
      "SELECT encrypted_access_token, token_iv FROM t3_connections WHERE id = 'default'",
    ).first<{
      encrypted_access_token: string;
      token_iv: string;
    }>();
    expect(rawRow).toBeTruthy();
    expect(rawRow?.encrypted_access_token).not.toContain("t3-secret-bearer-token-value");
    expect(
      await decryptT3Token(
        {
          ciphertext: rawRow?.encrypted_access_token ?? "",
          iv: rawRow?.token_iv ?? "",
        },
        TEST_T3_ENCRYPTION_KEY,
      ),
    ).toBe("t3-secret-bearer-token-value");

    const statusRes = await request("/api/t3/connection");
    expect(statusRes.status).toBe(200);
    const status = await statusRes.json<T3ConnectionStatus>();
    expect(status.connected).toBe(true);
    expect(status.mcpUrl).toBe(T3_MCP_URL);
    expect(status.expiringSoon).toBe(true);
    expect(status.expired).toBe(false);

    // Reusing the same OAuth state is rejected
    const replayRes = await app.request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=already-used`,
      { method: "GET" },
      env,
    );
    expect(replayRes.status).toBe(400);

    // Disconnect
    const delRes = await request("/api/t3/connection", { method: "DELETE" });
    expect(delRes.status).toBe(204);

    const afterDel = await (await request("/api/t3/connection")).json<T3ConnectionStatus>();
    expect(afterDel.connected).toBe(false);
  });

  it("lists remote T3 projects and manages read-only project mappings without calling project mutation tools", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    const remoteRes = await request("/api/t3/projects");
    expect(remoteRes.status).toBe(200);
    const { projects: remoteProjects } = await remoteRes.json<{ projects: T3RemoteProject[] }>();
    expect(remoteProjects).toEqual([
      {
        id: "t3-proj-bitig",
        title: "bitig",
        displayName: "Bitig Workspace",
        workspaceRoot: "/home/delirehberi/www/bitig",
      },
    ]);

    const capRes = await request("/api/t3/capabilities");
    expect(capRes.status).toBe(200);
    const { capabilities } = await capRes.json<{ capabilities: T3ModelCapability[] }>();
    expect(capabilities).toEqual([
      {
        providerInstanceId: "prov-claude",
        driverKind: "claude",
        displayName: "Claude Code",
        model: "claude-opus-4-7",
        label: "Claude Opus 4.7",
        options: [
          { id: "effort", values: ["low", "medium", "high"], default: "medium" },
          { id: "fastMode", values: [false, true] },
        ],
      },
      {
        providerInstanceId: "prov-codex",
        driverKind: "codex",
        displayName: "Codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
      },
    ]);

    // The model list is cached: a second request does not call orchestrator_capabilities again
    const capCalls = (): number => mockState.toolCalls.filter((call) => call.name === "orchestrator_capabilities").length;
    expect(capCalls()).toBe(1);
    const cachedRes = await request("/api/t3/capabilities");
    expect(await cachedRes.json<{ capabilities: T3ModelCapability[] }>()).toEqual({ capabilities });
    expect(capCalls()).toBe(1);

    const mapRes = await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });
    expect(mapRes.status).toBe(200);

    const listMapRes = await request("/api/t3/mappings");
    const { mappings } = await listMapRes.json<{ mappings: T3ProjectMapping[] }>();
    expect(mappings).toHaveLength(1);
    expect(mappings[0]?.t3ProjectId).toBe("t3-proj-bitig");

    // Verify no forbidden project mutation tool was called
    const calledNames = mockState.toolCalls.map((c) => c.name);
    expect(calledNames).not.toContain("t3_project_create");
    expect(calledNames).not.toContain("t3_project_update");
    expect(calledNames).not.toContain("t3_project_delete");
    expect(calledNames).not.toContain("t3_project_clone");
  });

  it("enforces pendingApproval, dependency, and project mapping gates before launching a T3 thread", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    const depRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Prerequisite task" }),
    });
    const depTask = await depRes.json<Task>();

    const unapprovedRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Needs approval first",
        pendingApproval: true,
      }),
    });
    const unapprovedTask = await unapprovedRes.json<Task>();

    const blockedRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Blocked task",
        dependsOn: [depTask.id],
      }),
    });
    const blockedTask = await blockedRes.json<Task>();

    // 1. Refused when pendingApproval is true
    const res1 = await request(`/api/tasks/${unapprovedTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res1.status).toBe(400);

    // 2. Refused when blocked by unfinished dependency
    const res2 = await request(`/api/tasks/${blockedTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res2.status).toBe(400);

    // 3. Refused when project is not mapped
    const res3 = await request(`/api/tasks/${depTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res3.status).toBe(400);

    // Map the project and launch depTask
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const launchRes = await request(`/api/tasks/${depTask.id}/t3-run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Bitig-Actor": "emre",
      },
      body: JSON.stringify({
        workspaceStrategy: "worktree",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
      }),
    });
    expect(launchRes.status).toBe(201);
    const launched = await launchRes.json<{ run: AgentRun; task: Task; code?: string }>();
    expect(launched.code).toBe("BIT-1");
    expect(launched.run.threadId).toBe("thread-abc-123");
    expect(launched.run.state).toBe("working");
    expect(launched.run.startedBy).toBe("emre");
    expect(launched.task.status).toBe("in_progress");
    expect(launched.task.startedBy).toBe("emre");

    const launchCall = mockState.toolCalls.find((c) => c.name === "t3_thread_launch");
    expect(launchCall?.arguments).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "BIT-1 Prerequisite task",
      clientRequestId: "BIT-1",
      workspaceStrategy: { type: "worktree", baseRef: "HEAD" },
      modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
    });
  });

  // The shared DDL predates migration 0032; failover tests create the tables they read and drop them after.
  const dropFailoverTables = [
    "DROP TABLE IF EXISTS provider_health",
    "DROP TABLE IF EXISTS model_levels",
    "DROP TABLE IF EXISTS host_provider_orders",
  ];
  const createFailoverTables = [
    ...dropFailoverTables,
    "CREATE TABLE provider_health (org_id text NOT NULL, host_id text NOT NULL, provider_instance_id text NOT NULL, pool text DEFAULT '' NOT NULL, status text NOT NULL, since integer NOT NULL, until integer NOT NULL, until_source text NOT NULL, reason text, updated_at integer NOT NULL)",
    "CREATE UNIQUE INDEX provider_health_scope_unique ON provider_health (org_id, host_id, provider_instance_id, pool)",
    "CREATE TABLE model_levels (org_id text NOT NULL, host_id text, provider_instance_id text NOT NULL, model text NOT NULL, options text, level_key text NOT NULL, rank integer NOT NULL, status text NOT NULL, source text NOT NULL, updated_at integer NOT NULL)",
    "CREATE UNIQUE INDEX model_levels_org_host_model_unique ON model_levels (org_id, host_id, provider_instance_id, model)",
    "CREATE TABLE host_provider_orders (org_id text NOT NULL, host_id text NOT NULL, provider_instance_id text NOT NULL, position integer NOT NULL, updated_at integer NOT NULL)",
  ];

  it("skips a provider at its limit at launch and refuses when every provider at the level is limited (#BIT-295)", async () => {
    await env.DB.batch(createFailoverTables.map((sql) => env.DB.prepare(sql)));
    try {
      await connectT3Host();
      const [connection] = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listConnections();
      if (!connection) throw new Error("T3 host was not connected");
      const failover = new D1ProviderFailoverStore(env.DB, connection.orgId);
      const now = Date.now();
      const limitUntil = now + 60 * 60 * 1000;
      for (const [providerInstanceId, model] of [["prov-claude", "claude-opus-4-7"], ["prov-codex", "gpt-codex-max"]] as const) {
        await failover.setModelLevel({
          hostId: connection.id, providerInstanceId, model, levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now,
        });
      }
      await failover.recordProviderHealth({
        hostId: connection.id, providerInstanceId: "prov-claude", status: "limited", untilSource: "parsed", until: limitUntil, now,
      });

      const project = await (await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })).json<Project>();
      await request(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
      const createTask = async (title: string): Promise<Task> => (await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      })).json<Task>();
      const launchOnClaude = (taskId: string): Promise<Response> => request(`/api/tasks/${taskId}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree", providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
      });

      const substituted = await createTask("Runs on the next provider");
      const launchRes = await launchOnClaude(substituted.id);
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun }>();
      expect(launched.run.providerInstanceId).toBe("prov-codex");
      expect(launched.run.model).toBe("gpt-codex-max");
      expect(mockState.toolCalls.find((call) => call.name === "t3_thread_launch")?.arguments).toMatchObject({
        modelSelection: { instanceId: "prov-codex", model: "gpt-codex-max" },
      });

      await failover.recordProviderHealth({
        hostId: connection.id, providerInstanceId: "prov-codex", status: "degraded", untilSource: "default", until: limitUntil, now,
      });
      const refused = await createTask("Waits for a reset");
      const launchCount = mockState.toolCalls.filter((call) => call.name === "t3_thread_launch").length;
      const refusedRes = await launchOnClaude(refused.id);
      expect(refusedRes.status).toBe(400);
      expect(await refusedRes.text()).toContain("No provider has a confirmed model available");
      expect(mockState.toolCalls.filter((call) => call.name === "t3_thread_launch")).toHaveLength(launchCount);
      const refusedTask = await (await request(`/api/tasks/${refused.id}`)).json<Task>();
      expect(refusedTask.status).toBe("todo");
    } finally {
      await env.DB.batch(dropFailoverTables.map((sql) => env.DB.prepare(sql)));
    }
  });

  it("continues a run that stops on a usage limit on the next provider in place, without offering a stronger level (#BIT-297)", async () => {
    await env.DB.batch(createFailoverTables.map((sql) => env.DB.prepare(sql)));
    try {
      await connectT3Host();
      const [connection] = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listConnections();
      if (!connection) throw new Error("T3 host was not connected");
      const failover = new D1ProviderFailoverStore(env.DB, connection.orgId);
      for (const [providerInstanceId, model] of [["prov-claude", "claude-opus-4-7"], ["prov-codex", "gpt-codex-max"]] as const) {
        await failover.setModelLevel({
          hostId: connection.id, providerInstanceId, model, levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: Date.now(),
        });
      }
      const project = await (await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })).json<Project>();
      await request(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
      const task = await (await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Keeps going on another provider" }),
      })).json<Task>();
      mockState.launchThreadId = "thread-usage-limit";
      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree", providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
      });
      expect(launchRes.status).toBe(201);

      mockState.threadStatus = "failed";
      mockState.activeRunId = null;
      mockState.recentRunStatus = "failed";
      mockState.threadItems = [
        { position: 0, type: "user_message", text: "Implement it" },
        { position: 1, type: "error", title: "Usage limit reached", text: "Claude usage limit reached. Resets in 2h." },
      ];
      const liveRes = await request(`/api/tasks/${task.id}/t3-run`);
      expect(liveRes.status).toBe(200);
      const live = await liveRes.json<T3TaskRunLiveResponse>();
      expect(live.run).toMatchObject({
        state: "working",
        threadId: "thread-usage-limit",
        providerInstanceId: "prov-codex",
        model: "gpt-codex-max",
        failoverAttempt: 1,
      });
      expect(live.nextLevelUp).toBeUndefined();
      expect(await failover.listActiveProviderHealth(connection.id, Date.now())).toEqual([
        expect.objectContaining({ providerInstanceId: "prov-claude", status: "limited", untilSource: "parsed" }),
      ]);
      const switches = (): number =>
        mockState.toolCalls.filter((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection).length;
      expect(mockState.toolCalls.findLast((call) => call.name === "t3_thread_configure")?.arguments).toMatchObject({
        threadId: "thread-usage-limit",
        modelSelection: { instanceId: "prov-codex", model: "gpt-codex-max" },
      });
      expect(String(mockState.toolCalls.findLast((call) => call.name === "t3_thread_send")?.arguments.message)).toContain(
        "Run `git status` first",
      );
      const comments = await (await request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
      expect(comments.map((comment) => comment.body)).toContain(
        "claude-opus-4-7 (prov-claude) hit its usage limit. Continued in place on gpt-codex-max (prov-codex) at level strong.",
      );

      // The thread runs on the new provider; later polls neither switch again nor switch back.
      mockState.threadStatus = "running";
      mockState.activeRunId = "run-after-failover";
      mockState.recentRunStatus = "running";
      const switchCount = switches();
      const again = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(again.run).toMatchObject({ state: "working", providerInstanceId: "prov-codex" });
      expect(switches()).toBe(switchCount);
    } finally {
      await env.DB.batch(dropFailoverTables.map((sql) => env.DB.prepare(sql)));
    }
  });

  it("checks live T3 thread status without auto-transitioning task status, and supports comment follow-ups, respond, and stop", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();

    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const taskRes = await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Live sync task" }),
    });
    const task = await taskRes.json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Simulate pending user-input question in T3
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-42"];
    mockState.pendingQuestions = [
      {
        id: "q-scope",
        header: "Scope",
        question: "Should we include migration?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ];

    const liveWaitingRes = await request(`/api/tasks/${task.id}/t3-run`);
    expect(liveWaitingRes.status).toBe(200);
    const liveWaiting = await liveWaitingRes.json<T3TaskRunLiveResponse>();
    expect(liveWaiting.run?.state).toBe("waiting_for_approval");
    expect(liveWaiting.pendingRequestId).toBe("req-42");
    expect(liveWaiting.pendingQuestions).toHaveLength(1);
    expect(liveWaiting.pendingQuestions[0]?.question).toBe("Should we include migration?");
    expect(liveWaiting.task?.needsHuman).toBe("Scope: Should we include migration?");
    const taskWhileWaiting = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskWhileWaiting.needsHuman).toBe("Scope: Should we include migration?");

    // Answer the pending question from Bitig
    const respondRes = await request(`/api/tasks/${task.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: "req-42",
        answers: { "q-scope": "Yes" },
      }),
    });
    expect(respondRes.status).toBe(200);
    const afterRespond = await respondRes.json<T3TaskRunLiveResponse>();
    expect(afterRespond.run?.state).toBe("working");
    expect(afterRespond.task?.needsHuman).toBeUndefined();
    const taskAfterRespond = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterRespond.needsHuman).toBeUndefined();

    // A person's comment is forwarded to the T3 thread as a follow-up
    const sendCallsBefore = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const commentRes = await request(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Please also update docs/security.md" }),
    });
    expect(commentRes.status).toBe(201);
    const sendCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCalls).toHaveLength(sendCallsBefore + 1);
    expect(sendCalls.at(-1)?.arguments).toMatchObject({
      threadId: "thread-abc-123",
      message: expect.stringContaining("Please also update docs/security.md") as unknown,
    });

    // The old follow-up endpoint is gone
    const msgRes = await request(`/api/tasks/${task.id}/t3-run/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(msgRes.status).toBe(404);

    // Simulate thread finished in T3: live check updates agent_runs.state to "finished"
    // but NEVER auto-transitions the Bitig task to "done"
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";

    const liveFinishedRes = await request(`/api/tasks/${task.id}/t3-run`);
    const liveFinished = await liveFinishedRes.json<T3TaskRunLiveResponse>();
    expect(liveFinished.run?.state).toBe("finished");

    const taskAfterFinished = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterFinished.status).toBe("in_progress");

    // Stop the thread
    const stopRes = await request(`/api/tasks/${task.id}/t3-run/stop`, {
      method: "POST",
    });
    expect(stopRes.status).toBe(200);
    const afterStop = await stopRes.json<T3TaskRunLiveResponse>();
    expect(afterStop.run?.state).toBe("stopped");
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_interrupt")).toBe(true);

    // Simulate T3 host offline
    mockState.failMcpConnection = true;
    const offlineRes = await request(`/api/tasks/${task.id}/t3-run`);
    const offline = await offlineRes.json<T3TaskRunLiveResponse>();
    expect(offline.run?.state).toBe("offline");
  });

  it("stores T3-reported elapsed time on finished runs and leaves it absent while the run is active (#BIT-163)", async () => {
    await connectT3Host();

    const projRes = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    });
    const project = await projRes.json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const launchTask = async (title: string): Promise<Task> => {
      const created = await (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
      await request(`/api/tasks/${created.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      return created;
    };
    const readLive = async (taskId: string): Promise<T3TaskRunLiveResponse> =>
      (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();

    // While the run is still going, T3 has no completion timestamp to report yet.
    const timed = await launchTask("Task with reported timing");
    mockState.recentRunStatus = "running";
    const running = await readLive(timed.id);
    expect(running.run?.elapsedMs).toBeUndefined();

    // Once T3 completes the run, Bitig stores the elapsed time on agent_runs.
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";
    mockState.recentRunTiming = {
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:02:05.500Z",
    };
    const finished = await readLive(timed.id);
    expect(finished.run?.state).toBe("finished");
    expect(finished.run?.elapsedMs).toBe(125_500);

    // The stored value survives a T3 outage: the offline response is read back from agent_runs.
    mockState.failMcpConnection = true;
    const offline = await readLive(timed.id);
    expect(offline.run?.state).toBe("offline");
    expect(offline.run?.elapsedMs).toBe(125_500);
    mockState.failMcpConnection = false;
  });

  it("forwards only people's comments on reachable runs to T3, and keeps the comment when T3 fails", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function createTask(title: string): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      });
      return res.json<Task>();
    }
    async function postComment(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const sendCount = (): number => mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;

    // A task without a T3 run: the comment is stored, nothing is sent
    const noRunTask = await createTask("No run");
    expect((await postComment(noRunTask.id, { body: "Any update?" })).status).toBe(201);
    expect(sendCount()).toBe(0);

    const task = await createTask("Has run");
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Agent comments never wake the agent
    expect((await postComment(task.id, { body: "Progress note", authorType: "agent", author: "claude" })).status).toBe(201);
    expect(sendCount()).toBe(0);

    // A person's comment on a finished run is sent with the task code and author, and the run resumes
    mockState.threadStatus = "idle";
    mockState.recentRunStatus = "completed";
    const finished = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(finished.run?.state).toBe("finished");
    expect((await postComment(task.id, { body: "Looks good, now add tests.", author: "emre" })).status).toBe(201);
    expect(sendCount()).toBe(1);
    const sent = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(sent?.arguments).toMatchObject({
      threadId: "thread-abc-123",
      message: `New comment on BIT-${String(task.number)} from emre:\n\nLooks good, now add tests.`,
    });
    const storedRun = await env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?")
      .bind(task.id)
      .first<{ state: string }>();
    expect(storedRun?.state).toBe("working");

    // T3 failure: the comment is still created, queued in D1, and dispatched once T3 reconnects (#BIT-161)
    mockState.failMcpConnection = true;
    const failedRes = await postComment(task.id, { body: "Are you there?" });
    expect(failedRes.status).toBe(201);
    const comments = await (await request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
    expect(comments.map((c) => c.body)).toContain("Are you there?");

    const queued = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(queued.run?.state).toBe("queued");
    mockState.failMcpConnection = false;
    const sendBeforeReconnect = sendCount();
    expect((await postComment(task.id, { body: "Ping after reconnect" })).status).toBe(201);
    expect(sendCount()).toBe(sendBeforeReconnect + 2);

    // Comment with attached files/images includes get_attachment instructions in forwarded T3 message and reply (BIT-170)
    const attRes = await request(`/api/tasks/${task.id}/attachments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "screenshot.png",
        mimeType: "image/png",
        data: "iVBORw0KGgo=",
      }),
    });
    expect(attRes.status).toBe(201);
    const uploadedAtt = await attRes.json<{ id: string; name: string }>();

    const commentWithImage = `See screenshot:\n\n![screenshot.png](/api/attachments/${uploadedAtt.id})`;
    expect((await postComment(task.id, { body: commentWithImage, author: "emre" })).status).toBe(201);
    const forwardedWithAtt = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(forwardedWithAtt?.arguments.threadId).toBe("thread-abc-123");
    expect(String(forwardedWithAtt?.arguments.message)).toContain(
      `get_attachment({ id: "${uploadedAtt.id}" })`,
    );

    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-att"];
    const replyRes = await request(`/api/tasks/${task.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: `![screenshot.png](/api/attachments/${uploadedAtt.id})`,
        author: "emre",
      }),
    });
    expect(replyRes.status).toBe(201);
    const repliedWithAtt = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(repliedWithAtt?.arguments.threadId).toBe("thread-abc-123");
    expect(String(repliedWithAtt?.arguments.message)).toContain(
      `get_attachment({ id: "${uploadedAtt.id}" })`,
    );
  });

  it("marks the T3 thread as settled when archiving a task, and still archives when T3 is unreachable", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function createTask(title: string): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      });
      return res.json<Task>();
    }
    async function patchTask(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const organizeCalls = () => mockState.toolCalls.filter((c) => c.name === "t3_thread_organize");

    // A task without a T3 run: archiving succeeds, no T3 organize call is made
    const noRunTask = await createTask("No T3 run");
    expect((await patchTask(noRunTask.id, { status: "archived" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(0);

    // A task with a T3 run: moving to done does not settle, moving to archived settles the T3 thread
    const task = await createTask("Has T3 run");
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect((await patchTask(task.id, { status: "done" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(0);

    const archiveRes = await patchTask(task.id, { status: "archived" });
    expect(archiveRes.status).toBe(200);
    const archivedTask = await archiveRes.json<Task>();
    expect(archivedTask.status).toBe("archived");
    expect(organizeCalls()).toHaveLength(1);
    expect(organizeCalls().at(-1)?.arguments).toEqual({
      action: "settle",
      threadId: "thread-abc-123",
    });
    const storedRun = await env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?")
      .bind(task.id)
      .first<{ state: string }>();
    expect(storedRun?.state).toBe("finished");

    // Editing an already-archived task (even with status: "archived" in payload) does not re-settle
    expect((await patchTask(task.id, { title: "Renamed while archived", status: "archived" })).status).toBe(200);
    expect(organizeCalls()).toHaveLength(1);

    // T3 failure: archiving still succeeds in Bitig
    const failingTask = await createTask("T3 fails on archive");
    await request(`/api/tasks/${failingTask.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    mockState.failMcpConnection = true;
    const failedArchiveRes = await patchTask(failingTask.id, { status: "archived" });
    expect(failedArchiveRes.status).toBe(200);
    expect((await failedArchiveRes.json<Task>()).status).toBe("archived");
  });

  it("replies to a waiting thread and switches its model first, only while the thread is not mid-turn (BIT-119)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Switch models" }),
      })
    ).json<Task>();

    function reply(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    const codexSelection = {
      providerInstanceId: "prov-codex",
      model: "gpt-6-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const listComments = async (): Promise<{ body: string; authorType: string; author?: string }[]> =>
      (await request(`/api/tasks/${task.id}/comments`)).json();

    // No run yet: the reply is refused and nothing is saved
    const noRunRes = await reply(task.id, { body: "Hello" });
    expect(noRunRes.status).toBe(400);
    expect(await listComments()).toHaveLength(0);

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    // Mid-turn: the switch is refused with 409, T3 is not reconfigured, no comment is saved
    mockState.threadStatus = "running";
    mockState.recentRunStatus = "running";
    mockState.activeRunId = "run-1";
    const busyRes = await reply(task.id, { body: "Use Codex", modelSelection: codexSelection });
    expect(busyRes.status).toBe(409);
    expect(await busyRes.json<{ error: string; state: string }>()).toMatchObject({ error: "thread_busy", state: "working" });
    expect(mockState.toolCalls.some((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection)).toBe(false);
    expect(mockState.toolCalls.some((call) => call.name === "t3_thread_send")).toBe(false);
    expect(await listComments()).toHaveLength(0);

    // Waiting on a person (usage limit or question): configure first, then send with a resume notice
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-limit"];
    const switchRes = await reply(task.id, { body: "Out of budget, continue on Codex.", author: "emre", modelSelection: codexSelection });
    expect(switchRes.status).toBe(201);
    const switched = await switchRes.json<{ comment: { body: string }; switchComment?: { body: string; author?: string }; run: AgentRun }>();

    const configureIndex = mockState.toolCalls.findIndex((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection);
    const sendIndex = mockState.toolCalls.findIndex((call) => call.name === "t3_thread_send");
    expect(configureIndex).toBeGreaterThanOrEqual(0);
    expect(sendIndex).toBeGreaterThan(configureIndex);
    expect(mockState.toolCalls[configureIndex]?.arguments).toEqual({
      threadId: "thread-abc-123",
      modelSelection: { instanceId: "prov-codex", model: "gpt-6-sol", options: [{ id: "reasoningEffort", value: "high" }] },
    });
    const sentMessage = String(mockState.toolCalls[sendIndex]?.arguments.message);
    expect(mockState.toolCalls[sendIndex]?.arguments.mode).toBe("auto");
    expect(sentMessage).toMatch(/^The thread switched to gpt-6-sol \(prov-codex, reasoningEffort: high\)\./);
    expect(sentMessage).toContain(`resume_from_checkpoint({ taskId: "BIT-${String(task.number)}" }) if that tool is available`);
    expect(sentMessage).toContain(`otherwise call get_task({ id: "BIT-${String(task.number)}" })`);
    expect(sentMessage).toContain(`New comment on BIT-${String(task.number)} from emre:\n\nOut of budget, continue on Codex.`);

    expect(switched.switchComment?.body).toBe(
      "Model switched from claude-opus-4-7 (prov-claude) to gpt-6-sol (prov-codex, reasoningEffort: high).",
    );
    expect(switched.switchComment?.author).toBe("bitig");
    expect(switched.run).toMatchObject({
      state: "working",
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
    });
    const comments = await listComments();
    expect(comments.map((c) => [c.authorType, c.body])).toEqual([
      ["agent", "Model switched from claude-opus-4-7 (prov-claude) to gpt-6-sol (prov-codex, reasoningEffort: high)."],
      ["human", "Out of budget, continue on Codex."],
    ]);
    const stored = await env.DB.prepare(
      "SELECT model, provider_instance_id, model_options FROM agent_runs WHERE task_id = ?",
    )
      .bind(task.id)
      .first<{ model: string; provider_instance_id: string; model_options: string }>();
    expect(stored).toEqual({
      model: "gpt-6-sol",
      provider_instance_id: "prov-codex",
      model_options: JSON.stringify([{ id: "reasoningEffort", value: "high" }]),
    });
    const liveRun = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(liveRun.run?.model).toBe("gpt-6-sol");

    // The switch shows in the task's activity through the comments
    const taskAfter = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfter.updatedBy).toBe("you");

    // Same model again: no switch, the reply is only sent
    mockState.threadStatus = "idle";
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    const configureCalls = (): number =>
      mockState.toolCalls.filter((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection).length;
    const sameRes = await reply(task.id, { body: "One more thing", modelSelection: codexSelection });
    expect(sameRes.status).toBe(201);
    const same = await sameRes.json<{ switchComment?: unknown }>();
    expect(same.switchComment).toBeUndefined();
    expect(configureCalls()).toBe(1);
    expect(String(mockState.toolCalls.filter((call) => call.name === "t3_thread_send").at(-1)?.arguments.message)).toMatch(
      /^New comment on BIT-/,
    );

    // Finished turn: switching again is allowed
    const backRes = await reply(task.id, {
      body: "Back to Claude",
      modelSelection: { providerInstanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(backRes.status).toBe(201);
    expect(configureCalls()).toBe(2);
    const back = await backRes.json<{ run: AgentRun }>();
    expect(back.run.model).toBe("claude-opus-4-7");
    expect(back.run.modelOptions).toBeUndefined();

    // T3 unreachable: the reply is saved and durably queued in D1 (#BIT-161)
    mockState.failMcpConnection = true;
    const commentCount = (await listComments()).length;
    const downRes = await reply(task.id, { body: "Anyone?", modelSelection: codexSelection });
    expect(downRes.status).toBe(201);
    const downBody = await downRes.json<{ run: AgentRun }>();
    expect(downBody.run.state).toBe("queued");
    expect(await listComments()).toHaveLength(commentCount + 1);

    // Invalid input is rejected
    mockState.failMcpConnection = false;
    expect((await reply(task.id, { body: "  " })).status).toBe(400);
    expect((await reply(task.id, { body: "x", modelSelection: { model: "gpt-6-sol" } })).status).toBe(400);
  });

  it("starts a fresh checkpoint-seeded T3 thread and settles the prior thread when freshSession is true (BIT-165)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Long-running migration",
          description: "Migrate worker endpoints",
        }),
      })
    ).json<Task>();

    function reply(taskId: string, payload: Record<string, unknown>): Promise<Response> {
      return request(`/api/tasks/${taskId}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bitig-Actor": "emre" },
        body: JSON.stringify(payload),
      });
    }

    mockState.launchThreadId = "thread-initial-1";
    const initialLaunchRes = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceStrategy: "worktree",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
      }),
    });
    expect(initialLaunchRes.status).toBe(201);
    const initialLaunched = await initialLaunchRes.json<{ run: AgentRun }>();

    // Save a checkpoint and Git metadata from the prior session
    const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
    await storage.saveCheckpoint({
      taskId: task.id,
      stepIndex: 1,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "Completed schema and storage changes.",
        modifiedArtifacts: ["packages/core/src/domain/t3.ts"],
        decisionsMade: ["Used exactOptional boolean flag"],
        nextStepInstructions: "Wire worker reply endpoint and UI toggle.",
      },
    });
    const store = new T3D1Store(env.DB);
    const fullSha = "1234567890abcdef1234567890abcdef12345678";
    await store.updateAgentRunGitMetadata(
      task.id,
      initialLaunched.run.id,
      "thread-initial-1",
      {
        branch: "feat/bit-165",
        headSha: fullSha,
        diffStat: { filesChanged: 2, insertions: 48, deletions: 4 },
      },
      Date.now(),
    );

    // Mid-turn: freshSession is refused with 409 before saving comments or settling the thread
    mockState.threadStatus = "running";
    mockState.recentRunStatus = "running";
    mockState.activeRunId = "run-busy";
    const busyRes = await reply(task.id, {
      body: "Start fresh while busy",
      freshSession: true,
    });
    expect(busyRes.status).toBe(409);
    expect(await busyRes.json<{ error: string; state: string }>()).toMatchObject({
      error: "thread_busy",
      state: "working",
    });
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_organize")).toBe(false);
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);

    // Finished turn: freshSession settles the old thread and launches a new checkpoint-seeded thread
    mockState.threadStatus = "idle";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.launchThreadId = "thread-fresh-2";

    const codexSelection = {
      providerInstanceId: "prov-codex",
      model: "gpt-6-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const freshRes = await reply(task.id, {
      body: "Now add the UI checkbox and run tests.",
      author: "emre",
      freshSession: true,
      modelSelection: codexSelection,
    });
    expect(freshRes.status).toBe(201);
    const freshBody = await freshRes.json<{
      comment: { body: string };
      switchComment?: { body: string };
      run: AgentRun;
    }>();

    // 1. Old thread was settled via t3_thread_organize action: "settle", and t3_thread_send was NOT called
    const settleCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_organize");
    expect(settleCalls).toHaveLength(1);
    expect(settleCalls[0]?.arguments).toEqual({
      action: "settle",
      threadId: "thread-initial-1",
    });
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(false);

    // 2. New thread was launched with checkpoint, prior Git state, and follow-up comment in its prompt
    const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
    expect(launchCalls).toHaveLength(2);
    const freshLaunchArgs = launchCalls[1]?.arguments;
    expect(freshLaunchArgs).toMatchObject({
      projectId: "t3-proj-bitig",
      title: `BIT-${String(task.number)} Long-running migration`,
      workspaceStrategy: { type: "worktree", baseRef: "HEAD" },
      modelSelection: {
        instanceId: "prov-codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    });
    const freshPrompt = String(freshLaunchArgs?.message);
    expect(freshPrompt).toContain("## Latest Checkpoint (from prior session)");
    expect(freshPrompt).toContain("Completed schema and storage changes.");
    expect(freshPrompt).toContain("packages/core/src/domain/t3.ts");
    expect(freshPrompt).toContain("- **Prior Git State:** branch `feat/bit-165` · commit `1234567` · 2 files changed (+48 / -4)");
    expect(freshPrompt).toContain("## Follow-Up Instruction (Fresh T3 Session)");
    expect(freshPrompt).toContain("Follow this instruction from **emre**:\n\nNow add the UI checkbox and run tests.");
    expect(freshPrompt).toContain(`runId "${freshBody.run.id}"`);

    // 3. agent_runs points to the new threadId and model selection, with fresh Git metadata reset
    expect(freshBody.run).toMatchObject({
      taskId: task.id,
      threadId: "thread-fresh-2",
      state: "working",
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
      workspaceStrategy: "worktree",
      startedBy: "emre",
    });
    expect(freshBody.run.id).not.toBe(initialLaunched.run.id);
    expect(freshBody.run.branch).toBeUndefined();
    expect(freshBody.switchComment?.body).toBe(
      "Model switched from claude-opus-4-7 (prov-claude) to gpt-6-sol (prov-codex, reasoningEffort: high).",
    );
  });

  it("attaches CF-Access-Client-Id and CF-Access-Client-Secret headers when configured and surfaces a clear error when Cloudflare Access redirects to login", async () => {
    let requireServiceToken = true;
    const baseMockFetch = createMockT3Fetch(mockState);
    const gatedFetch: typeof fetch = (input, init) => {
      const req = input instanceof Request ? input : new Request(input, init);
      if (requireServiceToken) {
        const id = req.headers.get("CF-Access-Client-Id");
        const secret = req.headers.get("CF-Access-Client-Secret");
        if (id !== "cf-test-id.access" || secret !== "cf-test-secret") {
          return Promise.resolve(
            new Response(null, {
              status: 302,
              headers: {
                Location: "https://workouse.cloudflareaccess.com/cdn-cgi/access/login/t3.example.test",
              },
            }),
          );
        }
      }
      return baseMockFetch(input, init);
    };

    // Without Service Token credentials, Cloudflare Access 302 login redirect returns a clear error
    const blockedApp = createApp({ t3Fetch: gatedFetch });
    const blockedRes = await blockedApp.request(
      `${BASE_URL}/api/t3/oauth/start`,
      {
        method: "POST",
        headers: {
          Authorization: TEST_AUTH_HEADER,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
      },
      env,
    );
    expect(blockedRes.status).toBe(502);
    const blockedBody = await blockedRes.json<{ error: string; message: string }>();
    expect(blockedBody.error).toBe("cloudflare_access_blocked");
    expect(blockedBody.message).toContain("Cloudflare Access blocked the request");

    // With T3_CF_ACCESS_CLIENT_ID and T3_CF_ACCESS_CLIENT_SECRET configured, requests succeed
    const authedEnv: Env = {
      ...env,
      T3_CF_ACCESS_CLIENT_ID: "cf-test-id.access",
      T3_CF_ACCESS_CLIENT_SECRET: "cf-test-secret",
    };
    const startRes = await blockedApp.request(
      `${BASE_URL}/api/t3/oauth/start`,
      {
        method: "POST",
        headers: {
          Authorization: TEST_AUTH_HEADER,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
      },
      authedEnv,
    );
    expect(startRes.status).toBe(200);
    const { state } = await startRes.json<{ authorizationUrl: string; state: string }>();

    const callbackRes = await blockedApp.request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
      { method: "GET" },
      authedEnv,
    );
    expect(callbackRes.status).toBe(302);

    const projectsRes = await blockedApp.request(
      `${BASE_URL}/api/t3/projects`,
      {
        headers: { Authorization: TEST_AUTH_HEADER },
      },
      authedEnv,
    );
    expect(projectsRes.status).toBe(200);
    const { projects } = await projectsRes.json<{ projects: T3RemoteProject[] }>();
    expect(projects).toHaveLength(1);
    requireServiceToken = false;
  });

  it("lists and reconciles live T3 runs and active project sessions via GET /api/t3/runs (BIT-126)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Active session view" }),
      })
    ).json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // t3_thread_list returns the Bitig task thread as waiting on a pending request, plus a standalone running thread on the same mapped T3 project
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Active session view",
        link: `<${T3_ORIGIN}/threads/thread-abc-123>`,
        status: "waiting",
        pendingRequestCount: 1,
        model: "claude-opus-4-7",
        providerInstanceId: "prov-claude",
        settled: false,
        updatedAt: "2026-11-02T21:40:00Z",
      },
      {
        threadId: "thread-standalone-99",
        projectId: "t3-proj-bitig",
        title: "Ad-hoc refactor in T3",
        link: `${T3_ORIGIN}/threads/thread-standalone-99`,
        status: "running",
        model: "gpt-6-sol",
        providerInstanceId: "prov-codex",
        settled: false,
        updatedAt: "2026-11-02T21:45:00Z",
      },
      {
        threadId: "thread-settled-0",
        projectId: "t3-proj-bitig",
        title: "Finished thread",
        status: "completed",
        settled: true,
        updatedAt: "2026-11-02T20:00:00Z",
      },
    ];

    const runsRes = await request("/api/t3/runs");
    expect(runsRes.status).toBe(200);
    const body = await runsRes.json<T3RunsLiveResponse>();
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0]).toMatchObject({
      taskId: task.id,
      threadId: "thread-abc-123",
      state: "waiting_for_approval",
    });

    expect(body.activeSessions).toHaveLength(2);
    expect(body.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          projectId: project.id,
          t3ProjectId: "t3-proj-bitig",
          threadId: "thread-abc-123",
          taskId: task.id,
          state: "waiting_for_approval",
          model: "claude-opus-4-7",
        }),
        expect.objectContaining({
          projectId: project.id,
          t3ProjectId: "t3-proj-bitig",
          threadId: "thread-standalone-99",
          title: "Ad-hoc refactor in T3",
          state: "working",
          model: "gpt-6-sol",
        }),
      ]),
    );
  });
  it("keeps a run's https web link when T3 lists the thread with a t3-thread:// link (BIT-219)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Keep web link" }),
      })
    ).json<Task>();

    mockState.launchThreadId = "thread-link-1";
    mockState.launchEnvironmentId = "env-1";
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // t3_thread_list returns non-web `t3-thread://` links; the launch link must survive every poll.
    mockState.threadList = [
      {
        threadId: "thread-link-1",
        projectId: "t3-proj-bitig",
        title: "Keep web link",
        link: "<t3-thread://v2/thread-link-1>",
        status: "running",
        activeRunId: "run-link-1",
        pendingRequestCount: 0,
        pendingBackgroundTasks: [],
        model: "claude-opus-4-7",
        providerInstanceId: "prov-claude",
        settled: false,
        updatedAt: "2026-11-19T20:00:00Z",
      },
    ];

    const expectedLink = `${T3_ORIGIN}/env-1/thread-link-1`;
    for (let poll = 0; poll < 2; poll += 1) {
      const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
      expect(body.runs).toEqual([expect.objectContaining({ taskId: task.id, threadId: "thread-link-1", link: expectedLink })]);
    }
  });

  it("repairs a run link an earlier poll replaced with t3-thread:// from the host's web-link template (BIT-215)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const createTask = async (title: string) =>
      (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
    const healthy = await createTask("Healthy link");
    const broken = await createTask("Broken link");
    mockState.launchThreadIds = ["thread-healthy", "thread-broken"];
    mockState.launchEnvironmentId = "env-1";
    for (const task of [healthy, broken]) {
      await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
      });
    }
    // Data written before the fix: the stored link is already the non-web list link.
    await env.DB.prepare("UPDATE agent_runs SET link = ? WHERE task_id = ?")
      .bind("<t3-thread://v2/env-1/thread-broken>", broken.id)
      .run();
    mockState.threadList = ["thread-healthy", "thread-broken"].map((threadId) => ({
      threadId,
      projectId: "t3-proj-bitig",
      link: `<t3-thread://v2/env-1/${threadId}>`,
      status: "running",
      activeRunId: `run-${threadId}`,
      pendingRequestCount: 0,
      pendingBackgroundTasks: [],
      settled: false,
    }));

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(body.runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskId: broken.id, link: `${T3_ORIGIN}/env-1/thread-broken` }),
        expect.objectContaining({ taskId: healthy.id, link: `${T3_ORIGIN}/env-1/thread-healthy` }),
      ]),
    );
    expect((await new T3D1Store(env.DB).getAgentRunByTaskId(broken.id))?.link).toBe(`${T3_ORIGIN}/env-1/thread-broken`);
  });

  it("derives an untracked thread's web link from a launch link on the same host and keeps listed http(s) links (BIT-219)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Template source" }),
      })
    ).json<Task>();
    // A tracked launch on the host supplies the `<origin>/<environmentId>` template for untracked threads.
    mockState.launchThreadId = "thread-tracked-0";
    mockState.launchEnvironmentId = "env-1";
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });
    mockState.threadList = [
      {
        threadId: "thread-free-2",
        projectId: "t3-proj-bitig",
        title: "Untracked session",
        link: "t3-thread://v2/thread-free-2",
        status: "running",
        activeRunId: "run-free-2",
        pendingRequestCount: 0,
        settled: false,
      },
      {
        threadId: "thread-free-3",
        projectId: "t3-proj-bitig",
        title: "Untracked with web link",
        link: "https://t3.example.test/env-1/thread-free-3",
        status: "running",
        activeRunId: "run-free-3",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(body.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ threadId: "thread-free-2", link: `${T3_ORIGIN}/env-1/thread-free-2` }),
        expect.objectContaining({ threadId: "thread-free-3", link: "https://t3.example.test/env-1/thread-free-3" }),
      ]),
    );
  });

  it("leaves an untracked thread without a link when no launch link on its host shows the web-link form (BIT-219)", async () => {
    await connectT3Host();
    await createMappedBitigProject();
    mockState.threadList = [
      {
        threadId: "thread-free-4",
        projectId: "t3-proj-bitig",
        title: "Untracked, no template",
        link: "t3-thread://v2/thread-free-4",
        status: "running",
        activeRunId: "run-free-4",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const session = body.activeSessions?.find((candidate) => candidate.threadId === "thread-free-4");
    expect(session).toBeDefined();
    expect(session).not.toHaveProperty("link");
  });

  async function createMappedBitigProject(): Promise<Project> {
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
    return project;
  }

  it("lists active threads by status, so a quiet active thread beyond the newest page stays visible (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    // More finished threads than the host page holds; the quiet running thread is listed last.
    const finishedThreadCount = 250;
    mockState.threadList = [
      ...Array.from({ length: finishedThreadCount }, (_, index) => ({
        threadId: `thread-done-${String(index)}`,
        projectId: "t3-proj-bitig",
        status: "completed",
        settled: true,
        updatedAt: `2026-11-02T22:${String(index % 60).padStart(2, "0")}:00Z`,
      })),
      {
        threadId: "thread-quiet",
        projectId: "t3-proj-bitig",
        title: "Quiet long run",
        status: "running",
        activeRunId: "run-quiet",
        pendingRequestCount: 0,
        settled: false,
        updatedAt: "2026-11-01T08:00:00Z",
      },
    ];

    const body = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(mockState.toolCalls.findLast((c) => c.name === "t3_thread_list")?.arguments).toMatchObject({
      statuses: ["running", "starting", "preparing", "queued", "waiting"],
    });
    expect(body.hostErrors).toEqual([]);
    expect(body.activeSessions).toEqual([
      expect.objectContaining({
        threadId: "thread-quiet",
        projectId: project.id,
        title: "Quiet long run",
        state: "working",
      }),
    ]);
  });

  it("shows a waiting thread as waiting for approval, from the list and from a thread read (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Waiting on a person" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // The list carries all live fields: the waiting state comes straight from the list without reading the thread
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Waiting on a person",
        status: "waiting",
        activeRunId: null,
        latestRunId: "run-7",
        pendingRequestCount: 1,
        pendingBackgroundTasks: [],
        settled: false,
        updatedAt: "2026-11-02T21:40:00Z",
      },
    ];
    mockState.toolCalls = [];
    const fromList = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_read" && c.arguments.threadId === "thread-abc-123")).toBe(
      false,
    );
    expect(fromList.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "waiting_for_approval" }),
    ]);
    expect(fromList.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "waiting_for_approval" }),
    ]);

    // Without pendingBackgroundTasks in the list, the tracked run's thread is read instead of trusted (#BIT-280)
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 1,
        settled: false,
      },
    ];
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.toolCalls = [];
    const fromRead = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_read" && c.arguments.threadId === "thread-abc-123")).toBe(
      true,
    );
    expect(fromRead.runs).toEqual([
      expect.objectContaining({ taskId: task.id, state: "waiting_for_approval" }),
    ]);
    mockState.pendingRequestCount = 0;
  });

  it.each([
    {
      name: "fails a completed turn that ends on the provider's NOT_FOUND message after doing work (BIT-336)",
      runs: 1,
      items: [
        { position: 0, type: "user_message", text: "Start the task" },
        { position: 1, type: "dynamic_tool", text: "Read a file" },
        { position: 2, type: "assistant_message", text: "Requested entity was not found." },
        { position: 3, type: "checkpoint", text: "[]" },
      ],
      expected: { status: "failed", stopReason: "Requested entity was not found.", failedOnResume: undefined },
    },
    {
      name: "reports a resumed session that fails at once with NOT_FOUND (BIT-336)",
      runs: 2,
      items: [
        { position: 0, type: "user_message", text: "retry" },
        { position: 1, type: "assistant_message", text: "Requested entity was not found." },
      ],
      expected: { status: "failed", stopReason: "Requested entity was not found.", failedOnResume: true },
    },
    {
      name: "keeps a completed turn whose reply only quotes the NOT_FOUND message (BIT-336)",
      runs: 1,
      items: [
        { position: 0, type: "user_message", text: "Start the task" },
        { position: 1, type: "assistant_message", text: "Handled \"Requested entity was not found.\" and added tests." },
      ],
      expected: { status: "completed", stopReason: undefined, failedOnResume: undefined },
    },
  ])("$name", async ({ runs, items, expected }) => {
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.pendingRequestCount = 0;
    mockState.threadItems = items;
    mockState.earlierRunCount = runs - 1;
    const mcpClient = new T3McpClient({
      mcpUrl: T3_MCP_URL,
      accessToken: "t3-secret-bearer-token-value",
      fetchFn: createMockT3Fetch(mockState),
    });

    const readout = await mcpClient.readThreadLiveStatus("thread-abc-123");

    expect({
      status: readout.thread?.status,
      stopReason: readout.stopReason,
      failedOnResume: readout.failedOnResume,
    }).toEqual(expected);
  });

  it("parses pendingBackgroundTasks, ignores pull-request-watch entries, and keeps runs working while background commands run (#BIT-280)", async () => {
    // Unit tests for parsePendingBackgroundTasks
    expect(parsePendingBackgroundTasks(undefined)).toBeUndefined();
    expect(parsePendingBackgroundTasks(null)).toBeUndefined();
    expect(parsePendingBackgroundTasks("not-an-array")).toBeUndefined();
    expect(parsePendingBackgroundTasks([])).toEqual([]);
    expect(
      parsePendingBackgroundTasks([
        {
          taskId: "pull-request-watch:github.com/delirehberi/bitig#42",
          kind: "monitor",
          description: "Watching pull request #42",
          awaited: true,
        },
        { taskId: "cmd-make-1", kind: "command", description: "make check" },
        { id: "bg-2", kind: "background_task", awaited: true },
        "cmd-raw-3",
        { taskId: "   " },
        null,
      ]),
    ).toEqual([
      { taskId: "cmd-make-1", kind: "command", description: "make check" },
      { taskId: "bg-2", kind: "background_task", awaited: true },
      { taskId: "cmd-raw-3" },
    ]);
    expect(
      parsePendingBackgroundTasks([
        { taskId: "pull-request-watch:github.com/delirehberi/bitig#42", kind: "monitor", awaited: true },
      ]),
    ).toEqual([]);

    // Worker client listThreads + readThreadLiveStatus parsing
    mockState.threadList = [
      {
        threadId: "thread-bg-list",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        pendingRequestCount: 0,
        pendingBackgroundTasks: [
          { taskId: "pull-request-watch:github.com/delirehberi/bitig#7", kind: "monitor", awaited: true },
          { taskId: "cmd-make-99", kind: "command", description: "make test" },
        ],
        settled: false,
      },
      {
        threadId: "thread-no-field",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        pendingRequestCount: 0,
        settled: true,
      },
    ];
    const mcpClient = new T3McpClient({
      mcpUrl: T3_MCP_URL,
      accessToken: "t3-secret-bearer-token-value",
      fetchFn: createMockT3Fetch(mockState),
    });
    const listed = await mcpClient.listThreads({ allProjects: true });
    expect(listed.find((t) => t.threadId === "thread-bg-list")?.pendingBackgroundTasks).toEqual([
      { taskId: "cmd-make-99", kind: "command", description: "make test" },
    ]);
    expect(listed.find((t) => t.threadId === "thread-no-field")?.pendingBackgroundTasks).toBeUndefined();

    const readout = await mcpClient.readThreadLiveStatus("thread-bg-list");
    expect(readout.thread?.pendingBackgroundTasks).toEqual([
      { taskId: "cmd-make-99", kind: "command", description: "make test" },
    ]);

    // End-to-end: completed thread with a running background `make` command stays `working` on /api/t3/runs and /api/tasks/:id/t3-run
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Background make command" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // T3 reports `completed` (not in T3_ACTIVE_THREAD_STATUSES) while a background `make` command is still pending.
    mockState.threadList = [];
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.pendingRequestCount = 0;
    mockState.pendingBackgroundTasks = [{ taskId: "cmd-make-1", kind: "command", description: "make check" }];

    const runsWhileBg = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsWhileBg.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "working" }),
    ]);
    const taskLiveWhileBg = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(taskLiveWhileBg.run?.state).toBe("working");

    // Awaited background command: T3 reports `waiting` with pendingRequestCount: 0 -> maps to `working`, not `waiting_for_approval`.
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 0,
        pendingBackgroundTasks: [{ taskId: "cmd-make-1", kind: "command", awaited: true }],
        settled: false,
      },
    ];
    mockState.threadStatus = "waiting";
    const runsWhileAwaited = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsWhileAwaited.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "working" }),
    ]);

    // Once only a PR-watch entry remains on a completed thread, Bitig marks the run `finished`.
    mockState.threadList = [];
    mockState.threadStatus = "completed";
    mockState.pendingBackgroundTasks = [
      { taskId: "pull-request-watch:github.com/delirehberi/bitig#42", kind: "monitor", awaited: true },
    ];
    const runsAfterBg = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsAfterBg.runs).toEqual([
      expect.objectContaining({ taskId: task.id, threadId: "thread-abc-123", state: "finished" }),
    ]);
  });

  it("syncs T3 pending interactive questions to task.needsHuman via GET /api/t3/runs without opening the task, clears on answer or external resume, and preserves manual needsHuman (#BIT-255)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Interactive T3 question" }),
      })
    ).json<Task>();

    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });

    // 1. Live list fields branch: T3 asks an interactive question; nobody opens the task.
    mockState.pendingRequestIds = ["req-list-1"];
    mockState.pendingQuestions = [
      {
        id: "q-env",
        header: "Deploy",
        question: "Ship to staging first?",
        options: [{ label: "Yes" }, { label: "No" }],
      },
    ];
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 1,
        settled: false,
      },
    ];

    const syncedFromList = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(syncedFromList.runs).toEqual([
      expect.objectContaining({ taskId: task.id, state: "waiting_for_approval" }),
    ]);
    const taskAfterListSync = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterListSync.needsHuman).toBe("Deploy: Ship to staging first?");
    expect(taskAfterListSync.updatedBy).toBe("bitig");
    expect(await (await request(`/api/tasks/${task.id}/run-milestones`)).json()).toEqual([
      expect.objectContaining({ detail: { kind: "question", question: "Deploy: Ship to staging first?" } }),
    ]);

    // 2. Answering in Bitig resumes the run and clears task.needsHuman.
    const respondRes = await request(`/api/tasks/${task.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-list-1", answers: { "q-env": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);
    const respondBody = await respondRes.json<T3TaskRunLiveResponse>();
    expect(respondBody.run?.state).toBe("working");
    expect(respondBody.task?.needsHuman).toBeUndefined();
    const taskAfterRespond = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterRespond.needsHuman).toBeUndefined();

    // 3. Fallback thread-read branch (no live fields in list) also sets task.needsHuman.
    mockState.threadList = [{ threadId: "thread-abc-123", projectId: "t3-proj-bitig", status: "waiting", settled: false }];
    mockState.threadStatus = "waiting";
    mockState.pendingRequestCount = 1;
    mockState.pendingRequestIds = ["req-read-2"];
    mockState.pendingQuestions = [{ id: "q-db", question: "Run database seed?" }];

    await request("/api/t3/runs");
    const taskAfterReadSync = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterReadSync.needsHuman).toBe("Run database seed?");
    expect(taskAfterReadSync.updatedBy).toBe("bitig");

    // 4. External T3 UI answer (waiting_for_approval -> working) auto-clears bitig-authored needsHuman.
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "running",
        activeRunId: "run-resumed",
        pendingRequestCount: 0,
        settled: false,
      },
    ];
    mockState.pendingRequestCount = 0;
    mockState.pendingRequestIds = [];
    mockState.pendingQuestions = [];

    await request("/api/t3/runs");
    const taskAfterExternalResume = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskAfterExternalResume.needsHuman).toBeUndefined();

    // 5. Manually-authored needsHuman is NOT clobbered when a non-question approval prompt resumes.
    await request(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Human note kept on resume" }),
    });
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 1,
        settled: false,
      },
    ];
    await request("/api/t3/runs");
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        status: "running",
        activeRunId: "run-resumed-2",
        pendingRequestCount: 0,
        settled: false,
      },
    ];
    await request("/api/t3/runs");
    const taskWithManualNeedsHuman = await (await request(`/api/tasks/${task.id}`)).json<Task>();
    expect(taskWithManualNeedsHuman.needsHuman).toBe("Human note kept on resume");
  });

  it("marks an umbrella child as needs_human when T3 asks a pending question and restores it to running when answered in Bitig (#BIT-255)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella", status: "in_progress" }),
      })
    ).json<Task>();
    const childA = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Child A", parentId: umbrella.id, status: "in_progress" }),
      })
    ).json<Task>();
    const childB = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Child B", parentId: umbrella.id, status: "in_progress" }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb",
      state: "waiting_subagent",
      startedAt: now,
      updatedAt: now,
    });
    await store.setAgentRunWaitingFor(umbrella.id, { childTaskId: childA.id, now });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: childA.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-a",
      parentTaskId: umbrella.id,
      state: "working",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: childB.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-b",
      parentTaskId: umbrella.id,
      state: "working",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({ parentTaskId: umbrella.id, childTaskId: childA.id, startedAt: now });
    await store.addAgentRunChild({ parentTaskId: umbrella.id, childTaskId: childB.id, startedAt: now });

    // Child A asks an interactive question while Child B keeps working.
    mockState.pendingRequestIds = ["req-child-a"];
    mockState.pendingQuestions = [{ id: "q-a", header: "API", question: "Use v2 endpoint?" }];
    mockState.threadList = [
      { threadId: "thread-umb", projectId: "t3-proj-bitig", status: "idle", activeRunId: null, pendingRequestCount: 0, settled: false },
      { threadId: "thread-child-a", projectId: "t3-proj-bitig", status: "waiting", activeRunId: null, pendingRequestCount: 1, settled: false },
      { threadId: "thread-child-b", projectId: "t3-proj-bitig", status: "running", activeRunId: "run-b", pendingRequestCount: 0, settled: false },
    ];

    await request("/api/t3/runs");

    const childAAfterSync = await (await request(`/api/tasks/${childA.id}`)).json<Task>();
    expect(childAAfterSync.needsHuman).toBe("API: Use v2 endpoint?");
    expect((await store.getAgentRunChild(umbrella.id, childA.id))?.state).toBe("needs_human");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");

    // Answering Child A in Bitig clears needsHuman and restores Child A's umbrella row to running.
    const respondRes = await request(`/api/tasks/${childA.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-child-a", answers: { "q-a": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);
    const childAAfterAnswer = await (await request(`/api/tasks/${childA.id}`)).json<Task>();
    expect(childAAfterAnswer.needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, childA.id))?.state).toBe("running");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");
  });

  it("clears umbrella needsHuman and restores finished umbrella run when child pending question is answered, while protecting umbrella's own waiting_for_approval (#BIT-337)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Umbrella waiting on child question",
          status: "in_progress",
          needsHuman: "Child A needs an answer",
        }),
      })
    ).json<Task>();
    const child = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child A",
          parentId: umbrella.id,
          status: "in_progress",
          needsHuman: "API: Use v2 endpoint?",
        }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb-337",
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: child.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-337",
      parentTaskId: umbrella.id,
      state: "waiting_for_approval",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({
      parentTaskId: umbrella.id,
      childTaskId: child.id,
      state: "needs_human",
      startedAt: now,
    });

    mockState.pendingRequestIds = ["req-child-337"];
    mockState.pendingQuestions = [{ id: "q-337", header: "API", question: "Use v2 endpoint?" }];

    const respondRes = await request(`/api/tasks/${child.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-child-337", answers: { "q-337": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);

    const umbrellaAfterAnswer = await (await request(`/api/tasks/${umbrella.id}`)).json<Task>();
    expect(umbrellaAfterAnswer.needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, child.id))?.state).toBe("running");
    const umbrellaRunAfterAnswer = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaRunAfterAnswer?.state).toBe("waiting_subagent");
    expect(umbrellaRunAfterAnswer?.waitingForTaskId).toBe(child.id);

    // If the umbrella itself is waiting_for_approval (its own T3 interactive question),
    // clearing a child's needsHuman must NOT clear the umbrella's needsHuman.
    await request(`/api/tasks/${child.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Child follow-up" }),
    });
    await request(`/api/tasks/${umbrella.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Umbrella own T3 question" }),
    });
    await store.updateAgentRunState(umbrella.id, { state: "waiting_for_approval", now: Date.now() });
    await request(`/api/tasks/${child.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: null }),
    });
    const umbrellaStillWaiting = await (await request(`/api/tasks/${umbrella.id}`)).json<Task>();
    expect(umbrellaStillWaiting.needsHuman).toBe("Umbrella own T3 question");
  });

  it("reconciles nested umbrella needsHuman when child needsHuman is cleared via REST or MCP and ignores no-op clears (#BIT-337)", async () => {
    const project = await createMappedBitigProject();

    const grandparent = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Grandparent umbrella",
          status: "in_progress",
          needsHuman: "Waiting on nested subtree",
        }),
      })
    ).json<Task>();
    const parent = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: grandparent.id,
          title: "Parent umbrella",
          status: "in_progress",
          needsHuman: "Waiting on child tasks",
        }),
      })
    ).json<Task>();
    const unrelatedChild = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Unblocked child",
          status: "in_progress",
        }),
      })
    ).json<Task>();

    // Editing a child that does NOT have needsHuman (sending needsHuman: null as the task form does)
    // must NOT clear parent or grandparent needsHuman.
    const noopPatch = await request(`/api/tasks/${unrelatedChild.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Unblocked child edited", needsHuman: null }),
    });
    expect(noopPatch.status).toBe(200);
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBe("Waiting on child tasks");
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBe("Waiting on nested subtree");

    // Add two blocked children under parent.
    const childA = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Blocked child A",
          status: "in_progress",
          needsHuman: "Need answer A",
        }),
      })
    ).json<Task>();
    const childB = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Blocked child B",
          status: "in_progress",
          needsHuman: "Need answer B",
        }),
      })
    ).json<Task>();

    // Clearing childA via REST keeps parent and grandparent blocked because childB still needs human.
    expect(
      (
        await request(`/api/tasks/${childA.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ needsHuman: null }),
        })
      ).status,
    ).toBe(200);
    expect((await (await request(`/api/tasks/${childA.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBe("Waiting on child tasks");
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBe("Waiting on nested subtree");

    // Clearing the last blocked child (childB) via MCP update_task clears both parent and grandparent.
    const mcpApp = new Hono<AppEnv>();
    const config = parseConfig(env);
    mcpApp.use("*", async (c, next) => {
      c.set("config", config);
      c.set("orgId", DEFAULT_ORGANISATION_ID);
      c.set("orgRole", "owner");
      c.set("storage", new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID }));
      c.set("t3Fetch", createMockT3Fetch(mockState));
      await next();
    });
    mcpApp.route("/mcp", mcpRouter);

    const mcpRes = await mcpApp.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "update_task", arguments: { id: childB.id, needsHuman: null } },
        }),
      },
      env,
    );
    expect(mcpRes.status).toBe(200);
    expect((await (await request(`/api/tasks/${childB.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBeUndefined();
  });

  it("clears umbrella needsHuman, transitions needs_human child row to done, and resumes umbrella when a needs_human child completes (#BIT-337)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Umbrella blocked on child",
          status: "in_progress",
          needsHuman: "Waiting on child completion",
        }),
      })
    ).json<Task>();
    const child = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child blocked then completed",
          status: "in_progress",
          needsHuman: "Please clarify spec",
        }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb-complete-337",
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: child.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-complete-337",
      parentTaskId: umbrella.id,
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({
      parentTaskId: umbrella.id,
      childTaskId: child.id,
      state: "needs_human",
      startedAt: now,
    });

    const sendsBefore = mockState.toolCalls.filter((call) => call.name === "t3_thread_send").length;
    const completeRes = await request(`/api/tasks/${child.id}/complete`, { method: "POST" });
    expect(completeRes.status).toBe(200);

    expect((await (await request(`/api/tasks/${umbrella.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, child.id))?.state).toBe("done");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("working");
    expect(mockState.toolCalls.filter((call) => call.name === "t3_thread_send").length).toBe(sendsBefore + 1);
  });

  it("keeps a failed host's sessions as stale and reports the host error (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Host goes away" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Host goes away",
        status: "running",
        activeRunId: "run-1",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const healthy = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(healthy.hostErrors).toEqual([]);
    expect(healthy.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "working" }),
    ]);
    expect(healthy.activeSessions?.[0]?.stale).toBeUndefined();

    const { hosts } = await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostId = hosts[0]?.id;
    expect(hostId).toBeDefined();

    mockState.failMcpConnection = true;
    const failed = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    mockState.failMcpConnection = false;
    expect(failed.hostErrors).toEqual([expect.objectContaining({ hostId })]);
    expect(failed.hostErrors?.[0]?.message).toContain("unreachable");
    // The tracked run keeps its last known state and is marked stale rather than dropped
    expect(failed.runs).toEqual([expect.objectContaining({ taskId: task.id, state: "working" })]);
    expect(failed.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "working", stale: true }),
    ]);
  });

  async function setupProjectSettlement(): Promise<{ project: Project; store: T3D1Store }> {
    await connectT3Host();
    const response = await request("/api/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Settlement", key: "SET" }),
    });
    const project = await response.json<Project>();
    const store = new T3D1Store(env.DB);
    const now = Date.now();
    await store.saveProjectThread({
      id: defaultIdGenerator(), projectId: project.id, t3ProjectId: "t3-proj-bitig",
      threadId: "settle-thread", title: "Settle me", state: "finished",
      workspaceStrategy: "root", startedAt: now, updatedAt: now,
    });
    return { project, store };
  }

  it.each(["running", "waiting", "idle"])("settles a %s project thread using live state (BIT-142)", async (status) => {
    const { project, store } = await setupProjectSettlement();
    mockState.threadStatus = status;
    mockState.recentRunStatus = status === "idle" ? "completed" : "running";
    mockState.pendingRequestCount = status === "waiting" ? 1 : 0;
    const response = await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    const actions = mockState.toolCalls.filter((call) =>
      call.name === "t3_thread_interrupt" || call.name === "t3_thread_organize");
    expect(actions).toEqual([
      ...(status === "idle" ? [] : [{ name: "t3_thread_interrupt", arguments: { threadId: "settle-thread", stop: true } }]),
      { name: "t3_thread_organize", arguments: { action: "settle", threadId: "settle-thread" } },
    ]);
    expect(await store.getProjectThread(project.id, "settle-thread")).toBeUndefined();
    const listed = await request(`/api/t3/projects/${project.id}/threads`);
    expect(await listed.json()).toEqual({ threads: [] });
  });

  it("rejects missing and other-project threads before contacting T3 (BIT-142)", async () => {
    const { project, store } = await setupProjectSettlement();
    const otherResponse = await request("/api/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Other", key: "OTH" }),
    });
    const other = await otherResponse.json<Project>();
    mockState.toolCalls = [];
    for (const [projectId, threadId] of [
      [project.id, "missing"], [other.id, "settle-thread"], [defaultIdGenerator(), "settle-thread"],
    ] as const) {
      const response = await request(`/api/t3/projects/${projectId}/threads/${threadId}/settle`, { method: "POST" });
      expect(response.status).toBe(404);
    }
    expect(mockState.toolCalls).toEqual([]);
    expect(await store.getProjectThread(project.id, "settle-thread")).toBeDefined();
  });

  it.each(["Thread is not running", "No active run"])("settles after a benign interruption race: %s", async (message) => {
    const { project } = await setupProjectSettlement();
    mockState.toolErrors = { t3_thread_interrupt: message };
    expect((await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" })).status).toBe(204);
    expect(mockState.toolCalls.some((call) => call.name === "t3_thread_organize")).toBe(true);
  });

  it.each(["t3_thread_read", "t3_thread_interrupt", "t3_thread_organize"])("preserves the project thread when %s fails", async (toolName) => {
    const { project, store } = await setupProjectSettlement();
    mockState.toolErrors = { [toolName]: "Permission denied" };
    const response = await request(`/api/t3/projects/${project.id}/threads/settle-thread/settle`, { method: "POST" });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "tool_error", message: "Permission denied" });
    expect(await store.getProjectThread(project.id, "settle-thread")).toBeDefined();
    if (toolName !== "t3_thread_organize") {
      expect(mockState.toolCalls.some((call) => call.name === "t3_thread_organize")).toBe(false);
    }
  });

  it("starts, lists, and messages project-level T3 threads without a task (BIT-127)", async () => {
    const createProject = async (name: string, key: string): Promise<Project> =>
      (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, key }),
        })
      ).json<Project>();
    const mapProject = (projectId: string): Promise<Response> =>
      request(`/api/t3/mappings/${projectId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
    const startThread = (projectId: string, payload: Record<string, unknown>): Promise<Response> =>
      request(`/api/t3/projects/${projectId}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    const sendMessage = (projectId: string, threadId: string, payload: Record<string, unknown>): Promise<Response> =>
      request(`/api/t3/projects/${projectId}/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");

    // Not connected yet: refused before T3 is called
    await mapProject(project.id);
    expect((await startThread(project.id, { prompt: "Check node" })).status).toBe(400);
    await connectT3Host();
    expect((await mapProject(project.id)).status).toBe(200);

    // Unknown project, invalid input, and an unmapped project are refused
    expect((await startThread("01a14ecf-281e-7436-8c52-a524c5fabc99", { prompt: "x" })).status).toBe(404);
    expect((await startThread(project.id, { prompt: "   " })).status).toBe(400);
    const unmappedRes = await startThread(other.id, { prompt: "Check node" });
    expect(unmappedRes.status).toBe(400);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_launch")).toBe(false);

    // Happy path: root workspace by default, model and options passed to T3
    mockState.launchThreadId = "thread-proj-1";
    const startRes = await startThread(project.id, {
      prompt: "Check the node version\nand pnpm too",
      modelSelection: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    });
    expect(startRes.status).toBe(201);
    const thread = await startRes.json<ProjectT3Thread>();
    expect(thread).toMatchObject({
      projectId: project.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-proj-1",
      title: "Check the node version",
      state: "working",
      workspaceStrategy: "root",
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
      modelOptions: [{ id: "effort", value: "high" }],
    });
    const launchCall = mockState.toolCalls.find((c) => c.name === "t3_thread_launch");
    expect(launchCall?.arguments).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "Check the node version",
      clientRequestId: thread.id,
      modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7", options: [{ id: "effort", value: "high" }] },
    });
    expect(launchCall?.arguments.workspaceStrategy).toBeUndefined();
    expect(String(launchCall?.arguments.message)).toContain("There is no Bitig task");
    expect(String(launchCall?.arguments.message)).toContain("Check the node version\nand pnpm too");

    // Worktree is still selectable
    mockState.launchThreadId = "thread-proj-2";
    const worktreeRes = await startThread(project.id, { prompt: "Try a branch", workspaceStrategy: "worktree" });
    expect(worktreeRes.status).toBe(201);
    expect((await worktreeRes.json<ProjectT3Thread>()).workspaceStrategy).toBe("worktree");

    // Listing reconciles state with t3_thread_list, newest first
    mockState.threadList = [
      { threadId: "thread-proj-1", projectId: "t3-proj-bitig", status: "waiting", pendingRequestCount: 1, settled: false },
      { threadId: "thread-proj-2", projectId: "t3-proj-bitig", status: "completed", settled: true },
    ];
    const listRes = await request(`/api/t3/projects/${project.id}/threads`);
    expect(listRes.status).toBe(200);
    const listed = await listRes.json<ProjectT3ThreadsResponse>();
    expect(listed.threads.map((t) => [t.threadId, t.state])).toEqual([
      ["thread-proj-2", "finished"],
      ["thread-proj-1", "waiting_for_approval"],
    ]);
    expect((await (await request(`/api/t3/projects/${other.id}/threads`)).json<ProjectT3ThreadsResponse>()).threads).toEqual([]);

    // Project threads show up as active sessions with their stored title
    const runs = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runs.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ threadId: "thread-proj-1", projectId: project.id, title: "Check the node version" }),
      ]),
    );

    // Messages only reach threads recorded for that project
    expect((await sendMessage(project.id, "thread-unknown", { body: "hi" })).status).toBe(404);
    expect((await sendMessage(other.id, "thread-proj-1", { body: "hi" })).status).toBe(404);
    expect((await sendMessage(project.id, "thread-proj-1", { body: "" })).status).toBe(400);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(false);

    // A plain follow-up goes to the thread as-is
    const followRes = await sendMessage(project.id, "thread-proj-1", { body: "  Now check wrangler  " });
    expect(followRes.status).toBe(201);
    expect((await followRes.json<ProjectT3Thread>()).state).toBe("working");
    const sendCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(sendCall?.arguments).toMatchObject({ threadId: "thread-proj-1", message: "Now check wrangler" });

    // A model switch is refused mid-turn and nothing is sent
    const codexSelection = { providerInstanceId: "prov-codex", model: "gpt-6-sol" };
    mockState.threadStatus = "running";
    mockState.activeRunId = "run-1";
    mockState.threadList = mockState.threadList.map((t) =>
      t.threadId === "thread-proj-1" ? { ...t, status: "running", activeRunId: "run-1", pendingRequestCount: 0 } : t,
    );
    const sendsBefore = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const busyRes = await sendMessage(project.id, "thread-proj-1", { body: "switch", modelSelection: codexSelection });
    expect(busyRes.status).toBe(409);
    expect(await busyRes.json()).toMatchObject({ error: "thread_busy", state: "working" });
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(sendsBefore);

    // Once the turn ends, the model switches and the follow-up carries the notice
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadList = mockState.threadList.map((t) =>
      t.threadId === "thread-proj-1" ? { ...t, status: "completed", activeRunId: null } : t,
    );
    const switchRes = await sendMessage(project.id, "thread-proj-1", { body: "switch", modelSelection: codexSelection });
    expect(switchRes.status).toBe(201);
    expect(await switchRes.json<ProjectT3Thread>()).toMatchObject({
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      state: "working",
    });
    const configureCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_configure").at(-1);
    expect(configureCall?.arguments).toMatchObject({
      threadId: "thread-proj-1",
      modelSelection: { instanceId: "prov-codex", model: "gpt-6-sol" },
    });
    const switchSend = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").at(-1);
    expect(String(switchSend?.arguments.message)).toMatch(/^The thread switched to gpt-6-sol \(prov-codex\)\./);
    expect(String(switchSend?.arguments.message)).not.toContain("resume_from_checkpoint");

    // Archived projects cannot start new threads
    await request(`/api/projects/${project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true }),
    });
    expect((await startThread(project.id, { prompt: "Check node" })).status).toBe(400);

    // When T3 is unreachable, active threads are listed as offline
    mockState.failMcpConnection = true;
    const offline = await (await request(`/api/t3/projects/${project.id}/threads`)).json<ProjectT3ThreadsResponse>();
    expect(offline.threads.find((t) => t.threadId === "thread-proj-1")?.state).toBe("offline");
    expect(offline.threads.find((t) => t.threadId === "thread-proj-2")?.state).toBe("finished");
  });

  it("starts planning threads in root without a worktree, passes interactionMode plan, and preserves work mode defaults (BIT-270)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const startThread = (body: Record<string, unknown>) =>
      request(`/api/t3/projects/${project.id}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // Rejects unknown mode
    expect((await startThread({ prompt: "Hi", mode: "unknown" })).status).toBe(400);

    // Planning mode forces workspaceStrategy: "root" even when "worktree" is passed,
    // sends interactionMode: "plan" to T3, and prepends the planning-partner header
    mockState.launchThreadId = "thread-plan-1";
    const planRes = await startThread({
      prompt: "What tasks are open and blocked?",
      mode: "planning",
      workspaceStrategy: "worktree",
      modelSelection: { providerInstanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(planRes.status).toBe(201);
    const planThread = await planRes.json<ProjectT3Thread>();
    expect(planThread).toMatchObject({
      projectId: project.id,
      threadId: "thread-plan-1",
      title: "What tasks are open and blocked?",
      mode: "planning",
      workspaceStrategy: "root",
      state: "working",
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
    });

    const planLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(planLaunchCall?.arguments).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "What tasks are open and blocked?",
      clientRequestId: planThread.id,
      interactionMode: "plan",
      modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(planLaunchCall?.arguments.workspaceStrategy).toBeUndefined();
    const planPrompt = String(planLaunchCall?.arguments.message);
    expect(planPrompt).toContain('Planning conversation for Bitig project "Bitig" (BIT).');
    expect(planPrompt).toContain("never edit files or run destructive commands");
    expect(planPrompt).toContain("add_task");
    expect(planPrompt).toContain("What tasks are open and blocked?");

    // Existing work threads still default to mode: "work", omit interactionMode, and honor worktree
    mockState.launchThreadId = "thread-work-1";
    const workRes = await startThread({
      prompt: "Spike a quick branch check",
      workspaceStrategy: "worktree",
    });
    expect(workRes.status).toBe(201);
    const workThread = await workRes.json<ProjectT3Thread>();
    expect(workThread).toMatchObject({
      threadId: "thread-work-1",
      mode: "work",
      workspaceStrategy: "worktree",
    });
    const workLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(workLaunchCall?.arguments.interactionMode).toBeUndefined();
    expect(workLaunchCall?.arguments.workspaceStrategy).toEqual({ type: "worktree", baseRef: "HEAD" });
    expect(String(workLaunchCall?.arguments.message)).toContain("There is no Bitig task");

    // Listing returns stored mode for both threads
    mockState.threadList = [
      { threadId: "thread-plan-1", projectId: "t3-proj-bitig", status: "completed", settled: true },
      { threadId: "thread-work-1", projectId: "t3-proj-bitig", status: "completed", settled: true },
    ];
    const listed = await (await request(`/api/t3/projects/${project.id}/threads`)).json<ProjectT3ThreadsResponse>();
    expect(listed.threads.map((t) => [t.threadId, t.mode, t.workspaceStrategy])).toEqual([
      ["thread-work-1", "work", "worktree"],
      ["thread-plan-1", "planning", "root"],
    ]);
  });

  it("injects bounded project context into new planning conversations and omits it from work threads (BIT-271)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bitig",
          key: "BIT",
          description: "Subscriptions-first AI planning & task system",
          resources: [
            { type: "repository", label: "GitHub", url: "https://github.com/workouse/bitig" },
            { type: "other", label: "Production", url: "https://bitig.workouse.com" },
            { type: "design", label: "Figma", url: "https://figma.com/file/bitig" },
          ],
        }),
      })
    ).json<Project>();

    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-ctx", t3ProjectTitle: "Bitig Workspace" }),
    });

    const createTask = async (body: Record<string, unknown>): Promise<Task> =>
      (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, ...body }),
        })
      ).json<Task>();

    const inProgress = await createTask({
      title: "Implement planning mode",
      status: "in_progress",
    });
    await request(`/api/tasks/${inProgress.id}/checkpoints/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "IN_PROGRESS",
        stateSnapshot: {
          summary: "Added mode column",
          modifiedArtifacts: ["packages/core/src/domain/t3.ts"],
          decisionsMade: ["Always run planning threads in root without a worktree."],
          nextStepInstructions: "Wire routes",
        },
      }),
    });

    const readyTodo = await createTask({
      title: "Add keyboard shortcuts",
      status: "todo",
    });
    await request(`/api/tasks/${readyTodo.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        author: "Emre",
        authorType: "human",
        body: "Match Cmd+Enter across composers.",
      }),
    });

    await createTask({
      title: "Build Conversations screen",
      status: "todo",
      dependsOn: [inProgress.id],
    });
    await createTask({
      title: "Configure OAuth app",
      status: "todo",
      needsHuman: "Approve callback URL in Cloudflare Access",
    });
    await createTask({
      title: "Draft: Distill conversation summary",
      status: "todo",
      pendingApproval: true,
    });

    mockState.launchThreadId = "thread-plan-ctx";
    const planRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "What is open in this project and what is blocked?",
        mode: "planning",
      }),
    });
    expect(planRes.status).toBe(201);

    const planLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    const launchedMessage = String(planLaunchCall?.arguments.message);
    const injectedContext = extractProjectT3PlanningContext(launchedMessage);
    if (injectedContext === undefined) {
      throw new Error("Expected injected planning context");
    }
    expect(injectedContext.length).toBeLessThanOrEqual(PROJECT_T3_CONTEXT_MAX_CHARS);
    expect(injectedContext).toContain('## Project context: "Bitig" (key: BIT)');
    expect(injectedContext).toContain("Subscriptions-first AI planning & task system");
    expect(injectedContext).toContain("- [repository] GitHub: https://github.com/workouse/bitig");
    expect(injectedContext).toContain("- [other] Production: https://bitig.workouse.com");
    expect(injectedContext).toContain("- [design] Figma: https://figma.com/file/bitig");
    expect(injectedContext).toContain("### Open tasks (5 total — 1 in progress, 1 todo, 2 blocked, 1 pending approval)");
    expect(injectedContext).toContain("BIT-1: Implement planning mode");
    expect(injectedContext).toContain("BIT-2: Add keyboard shortcuts");
    expect(injectedContext).toContain("BIT-3: Build Conversations screen (blocked by BIT-1)");
    expect(injectedContext).toContain("BIT-4: Configure OAuth app (needs human: Approve callback URL in Cloudflare Access)");
    expect(injectedContext).toContain("BIT-5: Draft: Distill conversation summary");
    expect(injectedContext).toContain("BIT-1 (decision): Always run planning threads in root without a worktree.");
    expect(injectedContext).toContain("BIT-2 (comment by Emre): Match Cmd+Enter across composers.");
    expect(injectedContext).toContain("list_tasks");
    expect(injectedContext).toContain("get_task");
    const conversation = await planRes.json<{ id: string }>();
    expect(launchedMessage).toContain(`conversation id is ${conversation.id}.`);
    expect(stripProjectT3PromptHeader(launchedMessage)).toBe("What is open in this project and what is blocked?");

    // Work threads do not inject <bitig-project-context>
    mockState.launchThreadId = "thread-work-no-ctx";
    const workRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Run typecheck", mode: "work" }),
    });
    expect(workRes.status).toBe(201);
    const workLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(String(workLaunchCall?.arguments.message)).not.toContain("<bitig-project-context>");
    expect(extractProjectT3PlanningContext(String(workLaunchCall?.arguments.message))).toBeUndefined();
  });

  it("takes an idea from a conversation without a project to a new project with draft tasks (BIT-277)", async () => {
    await connectT3Host();
    const json = { "Content-Type": "application/json" };
    const [host] = (await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>()).hosts;
    if (!host) throw new Error("Expected a connected host");

    // Without an ideas workspace the conversation cannot start
    const startIdea = (prompt: string) =>
      request("/api/t3/threads", { method: "POST", headers: json, body: JSON.stringify({ prompt }) });
    expect((await startIdea("A habit tracker")).status).toBe(400);

    expect(
      (
        await request("/api/t3/ideas-workspace", {
          method: "PUT",
          headers: json,
          body: JSON.stringify({ hostId: host.id, t3ProjectId: "t3-ideas", t3ProjectTitle: "bitig-ideas" }),
        })
      ).status,
    ).toBe(200);

    mockState.launchThreadId = "thread-idea-1";
    const startRes = await startIdea("A habit tracker");
    expect(startRes.status).toBe(201);
    const idea = await startRes.json<ProjectT3Thread>();
    expect(idea).toMatchObject({ threadId: "thread-idea-1", mode: "planning", workspaceStrategy: "root", state: "working" });
    expect(idea.projectId).toBeUndefined();
    const launch = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(launch?.arguments).toMatchObject({ projectId: "t3-ideas", interactionMode: "plan", clientRequestId: idea.id });
    expect(stripProjectT3PromptHeader(String(launch?.arguments.message))).toBe("A habit tracker");

    const listed = await (await request("/api/t3/threads")).json<{ threads: ProjectT3Thread[]; projectIds: string[] }>();
    expect(listed.threads.map((thread) => thread.id)).toEqual([idea.id]);

    // The agent's reply to the draft request becomes a proposal on the conversation
    const draftRes = await request("/api/t3/threads/thread-idea-1/project-draft", { method: "POST" });
    expect(draftRes.status).toBe(200);
    const requestedAt = (await draftRes.json<ProjectT3Thread>()).proposalRequestedAt;
    if (!requestedAt) throw new Error("Expected a pending draft request");
    const proposal = {
      name: "Habit Tracker",
      key: "HAB",
      kind: "personal",
      description: "Track daily habits.",
      tasks: [{ title: "Sketch the data model", description: "Habits and check-ins.", priority: "high" }, { title: "Build the daily view", description: "" }],
    };
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      { position: 0, type: "assistant_message", text: `Here you go.\n\n\`\`\`json\n${JSON.stringify({ requestedAt, ...proposal })}\n\`\`\``, status: "completed" },
    ];
    const read = await (await request("/api/t3/threads/thread-idea-1/messages")).json<ProjectT3ThreadMessagesResponse>();
    expect(read.thread.projectProposal).toEqual(proposal);
    expect(read.thread.proposalRequestedAt).toBeUndefined();

    // Confirming creates the project, its pending-approval tasks, and moves the conversation
    const createRes = await request("/api/t3/threads/thread-idea-1/project", {
      method: "POST",
      headers: json,
      body: JSON.stringify(proposal),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<{ project: Project; thread: ProjectT3Thread }>();
    expect(created.project).toMatchObject({ name: "Habit Tracker", key: "HAB" });
    expect(created.thread).toMatchObject({ id: idea.id, projectId: created.project.id });
    expect(created.thread.projectProposal).toBeUndefined();

    const tasks = await (await request(`/api/tasks?projectId=${created.project.id}`)).json<Task[]>();
    expect(tasks.map((task) => task.title)).toEqual(["Sketch the data model", "Build the daily view"]);
    expect(tasks.every((task) => task.pendingApproval === true && task.sourceThreadId === idea.id)).toBe(true);

    const afterGlobal = await (await request("/api/t3/threads")).json<{ threads: ProjectT3Thread[]; projectIds: string[] }>();
    expect(afterGlobal.threads).toEqual([]);
    expect(afterGlobal.projectIds).toEqual([created.project.id]);
    const inProject = await (await request(`/api/t3/projects/${created.project.id}/threads`)).json<ProjectT3ThreadsResponse>();
    expect(inProject.threads.map((thread) => thread.id)).toEqual([idea.id]);

    // The conversation is claimed once: a second confirmation leaves no extra project behind
    const again = await request("/api/t3/threads/thread-idea-1/project", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ ...proposal, name: "Second try", key: "SEC" }),
    });
    expect(again.status).toBe(404);
    const projects = await (await request("/api/projects")).json<Project[]>();
    expect(projects.map((project) => project.key)).toEqual(["HAB"]);
  });

  it("reads project-level T3 thread messages with paging and project scoping (BIT-131)", async () => {
    await connectT3Host();
    const createProject = async (name: string, key: string): Promise<Project> =>
      (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, key }),
        })
      ).json<Project>();

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-msg-1";
    await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Check node" }),
    });

    // Unknown project, unknown thread, or another project's thread -> 404
    expect((await request("/api/t3/projects/01a14ecf-281e-7436-8c52-a524c5fabc99/threads/thread-msg-1/messages")).status).toBe(404);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-unknown/messages`)).status).toBe(404);
    expect((await request(`/api/t3/projects/${other.id}/threads/thread-msg-1/messages`)).status).toBe(404);

    // Invalid after parameter -> 400
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=-1`)).status).toBe(400);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=abc`)).status).toBe(400);

    // Happy path: filters out non-message and malformed items, keeps user and assistant messages, reconciles state
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      {
        position: 0,
        type: "user_message",
        text: "Check node",
        textTruncated: false,
        status: "completed",
        updatedAt: "2026-11-03T10:00:00.000Z",
      },
      {
        position: 2,
        type: "dynamic_tool",
        text: "ignored tool call",
      },
      {
        position: -5,
        type: "assistant_message",
        text: "invalid position",
      },
      null,
      {
        position: 5,
        type: "assistant_message",
        text: "Node v22.11.0 is installed.",
        textTruncated: true,
        status: "completed",
        updatedAt: "2026-11-03T10:00:05.000Z",
      },
    ];

    const firstRes = await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages`);
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json<ProjectT3ThreadMessagesResponse>();
    expect(firstBody.thread.state).toBe("finished");
    expect(firstBody.messages).toEqual([
      {
        position: 0,
        role: "user",
        text: "Check node",
        truncated: false,
        status: "completed",
        updatedAt: "2026-11-03T10:00:00.000Z",
      },
      {
        position: 5,
        role: "assistant",
        text: "Node v22.11.0 is installed.",
        truncated: true,
        status: "completed",
        updatedAt: "2026-11-03T10:00:05.000Z",
      },
    ]);
    expect(firstBody.nextPosition).toBe(5);
    expect(firstBody.hasMore).toBe(false);

    // Paging with ?after=0 returns only messages with position > 0
    const afterRes = await request(`/api/t3/projects/${project.id}/threads/thread-msg-1/messages?after=0`);
    expect(afterRes.status).toBe(200);
    const afterBody = await afterRes.json<ProjectT3ThreadMessagesResponse>();
    expect(afterBody.messages.map((m) => m.position)).toEqual([5]);
    const readCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_read").at(-1);
    expect(readCall?.arguments).toMatchObject({
      threadId: "thread-msg-1",
      view: "messages",
      afterPosition: 0,
      limit: 100,
      maxCharsPerItem: 20_000,
    });
  });

  it("reads conversation run logs with paging and scoping for project and project-less threads (#BIT-349)", async () => {
    await connectT3Host();
    const json = { "Content-Type": "application/json" };
    const createProject = async (name: string, key: string): Promise<Project> =>
      (await request("/api/projects", { method: "POST", headers: json, body: JSON.stringify({ name, key }) })).json<Project>();

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-log-1";
    const createdProjectThread = await (
      await request(`/api/t3/projects/${project.id}/threads`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ prompt: "Check logs" }),
      })
    ).json<ProjectT3Thread>();

    // Unknown project, unknown thread, or another project's thread -> 404
    expect((await request("/api/t3/projects/01a14ecf-281e-7436-8c52-a524c5fabc99/threads/thread-log-1/run-log")).status).toBe(404);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-unknown/run-log`)).status).toBe(404);
    expect((await request(`/api/t3/projects/${other.id}/threads/thread-log-1/run-log`)).status).toBe(404);

    // Invalid after parameter -> 400
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=-1`)).status).toBe(400);
    expect((await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=abc`)).status).toBe(400);

    mockState.threadItems = [
      { position: 0, type: "user_message", text: "Check logs", updatedAt: "2026-11-03T10:00:00.000Z" },
      { position: 1, type: "command_execution", text: "pnpm test", updatedAt: "2026-11-03T10:00:02.000Z" },
      { position: 2, type: "assistant_message", text: "All green.", updatedAt: "2026-11-03T10:00:05.000Z" },
    ];

    const firstRes = await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log`);
    expect(firstRes.status).toBe(200);
    const firstBody = await firstRes.json<RunLogPage>();
    expect(firstBody).toEqual({
      runId: createdProjectThread.id,
      entries: [
        { position: 0, kind: "user", label: "You", text: "Check logs", at: "2026-11-03T10:00:00.000Z" },
        { position: 1, kind: "command", label: "Ran command", text: "pnpm test", at: "2026-11-03T10:00:02.000Z" },
        { position: 2, kind: "assistant", label: "Agent", text: "All green.", at: "2026-11-03T10:00:05.000Z" },
      ],
      nextPosition: 2,
      hasMore: false,
    });

    const afterRes = await request(`/api/t3/projects/${project.id}/threads/thread-log-1/run-log?after=1`);
    expect(afterRes.status).toBe(200);
    const afterBody = await afterRes.json<RunLogPage>();
    expect(afterBody.entries.map((entry) => entry.position)).toEqual([2]);
    const readCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_read").at(-1);
    expect(readCall?.arguments).toMatchObject({
      threadId: "thread-log-1",
      view: "activity",
      afterPosition: 1,
    });

    // Global (project-less) conversation run log
    const [host] = (await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>()).hosts;
    if (!host) throw new Error("Expected a connected host");
    await request("/api/t3/ideas-workspace", {
      method: "PUT",
      headers: json,
      body: JSON.stringify({ hostId: host.id, t3ProjectId: "t3-ideas", t3ProjectTitle: "bitig-ideas" }),
    });
    mockState.launchThreadId = "thread-idea-log-1";
    const idea = await (
      await request("/api/t3/threads", { method: "POST", headers: json, body: JSON.stringify({ prompt: "Brainstorm" }) })
    ).json<ProjectT3Thread>();

    const ideaRes = await request("/api/t3/threads/thread-idea-log-1/run-log");
    expect(ideaRes.status).toBe(200);
    const ideaBody = await ideaRes.json<RunLogPage>();
    expect(ideaBody.runId).toBe(idea.id);
    expect(ideaBody.entries.map((entry) => entry.position)).toEqual([0, 1, 2]);
  });

  it("auto-titles after the first assistant reply, preserves manual renames, pins on top, and settles on archive (#BIT-273)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-manage-1";
    const firstStartRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Can you please help me investigate why D1 foreign keys fail during local migrations?",
      }),
    });
    expect(firstStartRes.status).toBe(201);
    const firstCreated = await firstStartRes.json<ProjectT3Thread>();
    expect(firstCreated.titleSource).toBe("auto");

    mockState.launchThreadId = "thread-manage-2";
    const secondStartRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hi", mode: "planning" }),
    });
    expect(secondStartRes.status).toBe(201);

    // 1. First assistant reply on thread-manage-1 shortens its auto title to 3-6 words
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      {
        position: 1,
        type: "assistant_message",
        text: "I checked the D1 schema and found the migration drop order issue.",
        textTruncated: false,
        status: "completed",
      },
    ];
    const msgRes1 = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1/messages?after=0`);
    expect(msgRes1.status).toBe(200);
    const msgBody1 = await msgRes1.json<ProjectT3ThreadMessagesResponse>();
    expect(msgBody1.thread.title).toBe("Investigate why D1 foreign keys fail");
    expect(msgBody1.thread.titleSource).toBe("auto");

    // Greeting prompt on thread-manage-2 derives a readable short title from the first assistant reply
    mockState.threadItems = [
      {
        position: 1,
        type: "assistant_message",
        text: "Audit auth session cookie expiration across worker routes",
        textTruncated: false,
        status: "completed",
      },
    ];
    const msgRes2 = await request(`/api/t3/projects/${project.id}/threads/thread-manage-2/messages?after=0`);
    expect(msgRes2.status).toBe(200);
    expect((await msgRes2.json<ProjectT3ThreadMessagesResponse>()).thread.title).toBe(
      "Audit auth session cookie expiration across",
    );

    // 2. Validation rejects empty PATCH payload
    expect(
      (
        await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    // 3. Manual rename + pin sets titleSource = "manual", puts pinned thread on top, and resists auto-title overwrite
    const renamePinRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "  D1 foreign key audit  ", pinned: true }),
    });
    expect(renamePinRes.status).toBe(200);
    const renamedPinned = await renamePinRes.json<ProjectT3Thread>();
    expect(renamedPinned.title).toBe("D1 foreign key audit");
    expect(renamedPinned.titleSource).toBe("manual");
    expect(renamedPinned.pinnedAt).toBeTruthy();

    mockState.threadItems = [
      {
        position: 2,
        type: "assistant_message",
        text: "Another assistant message that must never overwrite a manual title.",
        textTruncated: false,
        status: "completed",
      },
    ];
    const afterManualMsg = await (
      await request(`/api/t3/projects/${project.id}/threads/thread-manage-1/messages?after=1`)
    ).json<ProjectT3ThreadMessagesResponse>();
    expect(afterManualMsg.thread.title).toBe("D1 foreign key audit");
    expect(afterManualMsg.thread.titleSource).toBe("manual");

    mockState.threadList = [
      { threadId: "thread-manage-1", projectId: "t3-proj-bitig", status: "completed", activeRunId: null, settled: false },
      { threadId: "thread-manage-2", projectId: "t3-proj-bitig", status: "completed", activeRunId: null, settled: false },
    ];
    const listedBeforeArchive = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(listedBeforeArchive.threads.map((t) => t.threadId)).toEqual(["thread-manage-1", "thread-manage-2"]);

    // 4. Archiving an active thread interrupts + settles it on T3 (#BIT-142 flow) and hides it from the default list
    mockState.toolCalls = [];
    mockState.threadList = [];
    mockState.threadStatus = "running";
    mockState.activeRunId = "run-live";
    mockState.recentRunStatus = "running";
    const archiveRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true }),
    });
    expect(archiveRes.status).toBe(200);
    const archivedThread = await archiveRes.json<ProjectT3Thread>();
    expect(archivedThread.archivedAt).toBeTruthy();
    expect(archivedThread.pinnedAt).toBeUndefined();
    expect(archivedThread.state).toBe("stopped");
    const settleActions = mockState.toolCalls.filter(
      (c) => c.name === "t3_thread_interrupt" || c.name === "t3_thread_organize",
    );
    expect(settleActions).toEqual([
      { name: "t3_thread_interrupt", arguments: { threadId: "thread-manage-1", stop: true } },
      { name: "t3_thread_organize", arguments: { action: "settle", threadId: "thread-manage-1" } },
    ]);

    mockState.threadList = [
      { threadId: "thread-manage-2", projectId: "t3-proj-bitig", status: "completed", activeRunId: null, settled: false },
    ];
    const defaultListAfterArchive = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(defaultListAfterArchive.threads.map((t) => t.threadId)).toEqual(["thread-manage-2"]);

    const archivedList = await (
      await request(`/api/t3/projects/${project.id}/threads?includeArchived=true`)
    ).json<ProjectT3ThreadsResponse>();
    expect(archivedList.threads.map((t) => t.threadId)).toEqual(["thread-manage-2", "thread-manage-1"]);

    // 5. Unarchiving restores it to the default list without calling settle again
    mockState.toolCalls = [];
    const unarchiveRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false }),
    });
    expect(unarchiveRes.status).toBe(200);
    expect((await unarchiveRes.json<ProjectT3Thread>()).archivedAt).toBeUndefined();
    expect(mockState.toolCalls).toHaveLength(0);

    const restoredList = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(restoredList.threads.map((t) => t.threadId)).toEqual(["thread-manage-2", "thread-manage-1"]);
  });

  it("surfaces stopReason from T3 activity error and system_notice items when a task run or project thread fails (#BIT-132)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        t3ProjectId: "t3-proj-bitig",
        t3ProjectTitle: "Bitig Workspace",
      }),
    });

    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Implement BIT-132" }),
      })
    ).json<Task>();
    mockState.launchThreadId = "thread-fail-task";
    const startTaskRes = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startTaskRes.status).toBe(201);

    mockState.launchThreadId = "thread-fail-proj";
    const startProjRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Run check" }),
    });
    expect(startProjRes.status).toBe(201);

    // Simulate Claude 5-hour usage limit failure on the latest turn
    mockState.threadStatus = "failed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "failed";
    mockState.threadItems = [
      {
        position: 0,
        type: "user_message",
        text: "Run check",
      },
      {
        position: 1,
        type: "system_notice",
        title: "Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 29m.",
      },
      {
        position: 2,
        type: "error",
        title: "Usage limit reached",
        text: "Claude API rate limit reached. Try again later.",
      },
    ];
    mockState.threadList = [
      {
        threadId: "thread-fail-proj",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];

    const expectedReason =
      "Usage limit reached: Claude API rate limit reached. Try again later. \u2014 Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h 29m.";

    const taskLiveRes = await request(`/api/tasks/${task.id}/t3-run`);
    expect(taskLiveRes.status).toBe(200);
    const taskLiveBody = await taskLiveRes.json<T3TaskRunLiveResponse>();
    expect(taskLiveBody.run?.state).toBe("failed");
    expect(taskLiveBody.stopReason).toBe(expectedReason);

    const listProjRes = await request(`/api/t3/projects/${project.id}/threads`);
    expect(listProjRes.status).toBe(200);
    const listProjBody = await listProjRes.json<ProjectT3ThreadsResponse>();
    expect(listProjBody.threads[0]?.state).toBe("failed");
    expect(listProjBody.threads[0]?.stopReason).toBe(expectedReason);

    const msgProjRes = await request(`/api/t3/projects/${project.id}/threads/thread-fail-proj/messages`);
    expect(msgProjRes.status).toBe(200);
    const msgProjBody = await msgProjRes.json<ProjectT3ThreadMessagesResponse>();
    expect(msgProjBody.thread.state).toBe("failed");
    expect(msgProjBody.thread.stopReason).toBe(expectedReason);
    expect(msgProjBody.stopReason).toBe(expectedReason);
  });

  it("refuses a root-checkout launch while another task's root session is active in the same T3 project (#BIT-134)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function createTask(title: string): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      });
      return res.json<Task>();
    }
    function launch(taskId: string, workspaceStrategy: "root" | "worktree"): Promise<Response> {
      return request(`/api/tasks/${taskId}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy }),
      });
    }
    async function storedRunState(taskId: string): Promise<string | null> {
      return env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?").bind(taskId).first<string>("state");
    }
    const launchCount = (): number => mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").length;

    const rootTask = await createTask("Edits the root checkout");
    const secondRootTask = await createTask("Also wants the root checkout");
    const isolatedTask = await createTask("Runs in its own worktree");

    // 1. The first root launch has nothing to collide with, so T3 is not even asked for its threads.
    mockState.launchThreadId = "thread-root-1";
    expect((await launch(rootTask.id, "root")).status).toBe(201);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_list")).toBe(false);

    // 2. A second root launch is refused while T3 reports the first thread as running.
    mockState.threadList = [
      { threadId: "thread-root-1", projectId: "t3-proj-bitig", status: "running", activeRunId: "run-1" },
    ];
    const launchesBefore = launchCount();
    const busyRes = await launch(secondRootTask.id, "root");
    expect(busyRes.status).toBe(409);
    const busyBody = await busyRes.json<{
      error: string;
      message: string;
      session: { threadId: string; state: string; taskId?: string; taskCode?: string; title?: string; link?: string };
    }>();
    expect(busyBody.error).toBe("workspace_busy");
    expect(busyBody.message).toContain("BIT-1");
    expect(busyBody.session).toEqual({
      threadId: "thread-root-1",
      state: "working",
      taskId: rootTask.id,
      taskCode: "BIT-1",
      title: "Edits the root checkout",
      link: `${T3_ORIGIN}/threads/thread-root-1`,
    });
    expect(launchCount()).toBe(launchesBefore);
    expect(mockState.toolCalls.findLast((c) => c.name === "t3_thread_list")?.arguments).toMatchObject({
      allProjects: false,
      projectId: "t3-proj-bitig",
    });
    const refusedTask = await (await request(`/api/tasks/${secondRootTask.id}`)).json<Task>();
    expect(refusedTask.status).toBe("todo");
    expect(await storedRunState(secondRootTask.id)).toBeNull();

    // 3. An isolated worktree launch is never blocked by a root session.
    mockState.launchThreadId = "thread-worktree-1";
    expect((await launch(isolatedTask.id, "worktree")).status).toBe(201);

    // 4. Once T3 reports the root thread as completed, the stale "working" run no longer blocks,
    //    is saved as finished, and an active worktree session does not count as a root conflict.
    mockState.threadList = [
      { threadId: "thread-root-1", projectId: "t3-proj-bitig", status: "completed", activeRunId: null, settled: true },
      { threadId: "thread-worktree-1", projectId: "t3-proj-bitig", status: "running", activeRunId: "run-2" },
    ];
    expect(await storedRunState(rootTask.id)).toBe("working");
    mockState.launchThreadId = "thread-root-2";
    const freedRes = await launch(secondRootTask.id, "root");
    expect(freedRes.status).toBe(201);
    expect((await freedRes.json<{ run: AgentRun }>()).run.workspaceStrategy).toBe("root");
    expect(await storedRunState(rootTask.id)).toBe("finished");
  });

  it("starts a role-assigned task with the composed role prompt and records the role version on the run (#BIT-231)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
    const JUNIOR_DEVELOPER_ROLE_ID = "01a30000-0000-7000-8000-000000000001";
    // This spec's schema predates the role tables, so the test adds them (migration 0042).
    for (const statement of roleTablesMigration.split("--> statement-breakpoint")) {
      await env.DB.prepare(statement.trim()).run();
    }
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Fix the login form", roleId: JUNIOR_DEVELOPER_ROLE_ID }),
      })
    ).json<Task>();
    expect(task.roleId).toBe(JUNIOR_DEVELOPER_ROLE_ID);

    mockState.launchThreadId = "thread-role-task";
    const startRes = await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startRes.status).toBe(201);
    const started = await startRes.json<{ run: AgentRun }>();
    expect(started.run).toMatchObject({
      roleId: JUNIOR_DEVELOPER_ROLE_ID,
      roleTemplateVersion: 2,
      roleForkedFromVersion: 2,
    });

    const launch = mockState.toolCalls.find((call) => call.name === "t3_thread_launch");
    const launchedPrompt = typeof launch?.arguments.message === "string" ? launch.arguments.message : "";
    expect(launchedPrompt).toContain("## Role: Junior Web Developer");
    expect(launchedPrompt).toContain("You are a junior web developer.");
    expect(launchedPrompt.indexOf("## Role: Junior Web Developer")).toBeLessThan(
      launchedPrompt.indexOf(`# BIT-${String(task.number)}: Fix the login form`),
    );
  });

  it("orchestrates child T3 sessions from an umbrella task with waiting_subagent state and completion/failure handback (#BIT-141)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function callMcpTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ isError?: boolean; text: string }> {
      const res = await app.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: TEST_MCP_AUTH_HEADER,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      const dataLine = raw
        .split("\n")
        .find((line) => line.startsWith("data: "));
      const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella roadmap" }),
      })
    ).json<Task>();
    const childOne = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child step one",
          parentId: umbrella.id,
          checklist: [{ text: "Write handler", done: true }],
        }),
      })
    ).json<Task>();
    const childTwo = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child step two",
          parentId: umbrella.id,
          dependsOn: [childOne.id],
        }),
      })
    ).json<Task>();

    // 1. Start the umbrella task in T3 (BIT-1).
    mockState.launchThreadId = "thread-umbrella";
    const startUmbrellaRes = await request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startUmbrellaRes.status).toBe(201);
    const startedUmbrella = await startUmbrellaRes.json<{ run: AgentRun }>();
    await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-1",
      runId: startedUmbrella.run.id,
      threadId: "thread-umbrella",
      metadata: {
        branch: "bitig/BIT-1",
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/bit-1",
        dirty: false,
      },
    });

    // 2. Starting BIT-2 via MCP start_t3_thread({ taskId: "BIT-2", parentTaskId: "BIT-1" }) launches BIT-2
    //    and transitions BIT-1's run to waiting_subagent.
    mockState.launchThreadId = "thread-child-1";
    const startChildOne = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
    });
    expect(startChildOne.isError).toBeUndefined();
    const launchedChildOne = JSON.parse(startChildOne.text) as { run: AgentRun; task: Task & { code: string } };
    expect(launchedChildOne.task.code).toBe("BIT-2");
    expect(launchedChildOne.task.status).toBe("in_progress");
    expect(launchedChildOne.run.threadId).toBe("thread-child-1");
    expect(launchedChildOne.run.parentTaskId).toBe(umbrella.id);

    // Starting another child while BIT-1 already waits on BIT-2 is refused.
    const concurrentAttempt = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(concurrentAttempt.isError).toBe(true);

    // 3. Even when BIT-1's T3 thread is idle ("completed"), live status reconciliation keeps BIT-1
    //    in waiting_subagent while BIT-2 is in_progress with an active run.
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.threadList = [
      {
        threadId: "thread-umbrella",
        projectId: "t3-proj-bitig",
        status: "completed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-child-1",
        projectId: "t3-proj-bitig",
        status: "running",
        pendingRequestCount: 0,
        activeRunId: "run-child-1",
        settled: false,
      },
    ];

    const umbrellaLiveDuringWait = await (
      await request(`/api/tasks/${umbrella.id}/t3-run`)
    ).json<T3TaskRunLiveResponse>();
    expect(umbrellaLiveDuringWait.run?.state).toBe("waiting_subagent");
    expect(umbrellaLiveDuringWait.run?.waitingForTaskId).toBe(childOne.id);

    const liveRunsDuringWait = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const reconciledUmbrella = liveRunsDuringWait.runs.find((r) => r.taskId === umbrella.id);
    expect(reconciledUmbrella?.state).toBe("waiting_subagent");
    expect(reconciledUmbrella?.waitingForTaskId).toBe(childOne.id);
    const umbrellaSession = liveRunsDuringWait.activeSessions?.find((s) => s.taskId === umbrella.id);
    expect(umbrellaSession?.state).toBe("waiting_subagent");
    expect(umbrellaSession?.waitingForTaskId).toBe(childOne.id);

    // 4. Child agent saves a checkpoint, posts a final comment, and completes BIT-2 via MCP complete_task.
    await callMcpTool("save_checkpoint", {
      taskId: "BIT-2",
      stepIndex: 0,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "Implemented child step one handler and tests.",
        modifiedArtifacts: ["src/step-one.ts"],
        decisionsMade: ["Used atomic D1 update"],
        nextStepInstructions: "Done.",
      },
    });
    await callMcpTool("add_comment", {
      taskId: "BIT-2",
      author: "claude-child",
      body: "Child step one verified and ready.",
    });

    const completedOne = await callMcpTool("complete_task", { id: "BIT-2" });
    expect(completedOne.isError).toBeUndefined();

    // Handback sent continuation prompt to BIT-1's thread, posted summary comment on BIT-1,
    // and moved BIT-1's run back to working with waitingForTaskId cleared.
    const sendCallOne = mockState.toolCalls.findLast((c) => c.name === "t3_thread_send");
    expect(sendCallOne?.arguments).toMatchObject({
      threadId: "thread-umbrella",
      mode: "auto",
    });
    expect(String(sendCallOne?.arguments.message)).toContain(
      "Child task BIT-2 that you started from BIT-1 is done.",
    );
    expect(String(sendCallOne?.arguments.message)).toContain("Implemented child step one handler and tests.");
    expect(String(sendCallOne?.arguments.message)).toContain("Child step one verified and ready.");

    const umbrellaCommentsAfterOne = await (
      await request(`/api/tasks/${umbrella.id}/comments`)
    ).json<{ body: string; author?: string }[]>();
    expect(umbrellaCommentsAfterOne.some((c) => c.body.includes("Started child task #BIT-2"))).toBe(true);
    expect(
      umbrellaCommentsAfterOne.some(
        (c) =>
          c.body.includes("Child task #BIT-2") &&
          c.body.includes("Implemented child step one handler and tests.") &&
          c.body.includes("Child step one verified and ready."),
      ),
    ).toBe(true);

    const umbrellaRowAfterOne = await env.DB.prepare(
      "SELECT state, waiting_for_task_id FROM agent_runs WHERE task_id = ?",
    )
      .bind(umbrella.id)
      .first<{ state: string; waiting_for_task_id: string | null }>();
    expect(umbrellaRowAfterOne).toEqual({ state: "working", waiting_for_task_id: null });

    // 5. Umbrella session now delegates BIT-3 (unblocked since BIT-2 is done).
    mockState.launchThreadId = "thread-child-2";
    const startChildTwo = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(startChildTwo.isError).toBeUndefined();

    // Simulate childTwo's T3 thread failing before BIT-3 is completed: live reconciliation notifies BIT-1.
    mockState.threadList = [
      {
        threadId: "thread-umbrella",
        projectId: "t3-proj-bitig",
        status: "completed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-child-2",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];
    const runsAfterChildFailure = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const childTwoRun = runsAfterChildFailure.runs.find((r) => r.taskId === childTwo.id);
    const umbrellaAfterChildFailure = runsAfterChildFailure.runs.find((r) => r.taskId === umbrella.id);
    expect(childTwoRun?.state).toBe("failed");
    expect(umbrellaAfterChildFailure?.state).toBe("working");
    expect(umbrellaAfterChildFailure?.waitingForTaskId).toBeUndefined();

    const sendCallFailure = mockState.toolCalls.findLast((c) => c.name === "t3_thread_send");
    expect(sendCallFailure?.arguments).toMatchObject({ threadId: "thread-umbrella" });
    expect(String(sendCallFailure?.arguments.message)).toContain(
      "The T3 session of child task #BIT-3 failed before the task was done.",
    );
  });

  it("includes task and umbrella attachments in initial and fresh follow-up launch prompts (#BIT-304)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "bitig" }),
    });

    async function callMcpTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ isError?: boolean; text: string }> {
      const res = await app.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: TEST_MCP_AUTH_HEADER,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
      const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    function lastLaunchPrompt(): string {
      const prompt = mockState.toolCalls.findLast((c) => c.name === "t3_thread_launch")?.arguments.message;
      return typeof prompt === "string" ? prompt : "";
    }

    // 1. No-attachment task: neither ## Attachments nor ## Umbrella Task Attachments appears.
    const plainTask = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Plain task without attachments" }),
      })
    ).json<Task>();
    mockState.launchThreadId = "thread-plain";
    expect(
      (
        await request(`/api/tasks/${plainTask.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const plainLaunchPrompt = lastLaunchPrompt();
    expect(plainLaunchPrompt).not.toContain("## Attachments");
    expect(plainLaunchPrompt).not.toContain("## Umbrella Task Attachments");

    // 2. Task-only attachments: small text inlined; binary & oversized text listed with get_attachment hints.
    const taskWithAtts = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Task with own attachments" }),
      })
    ).json<Task>();
    const smallSpec = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "spec.md",
          mimeType: "text/markdown",
          content: "# Task Spec\n\nImplement attachment inlining.\n",
        }),
      })
    ).json<{ id: string; size: number }>();
    const binaryImg = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "mockup.png",
          mimeType: "image/png",
          data: "iVBORw0KGgo=",
        }),
      })
    ).json<{ id: string; size: number }>();
    const hugeLog = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "huge.log",
          mimeType: "text/plain",
          content: "L".repeat(40_000),
        }),
      })
    ).json<{ id: string; size: number }>();

    mockState.launchThreadId = "thread-task-atts";
    expect(
      (
        await request(`/api/tasks/${taskWithAtts.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const taskAttsPrompt = lastLaunchPrompt();
    expect(taskAttsPrompt).toContain("## Attachments");
    expect(taskAttsPrompt).toContain(`### \`spec.md\` (\`text/markdown\`, ${String(smallSpec.size)} bytes, id: \`${smallSpec.id}\`)`);
    expect(taskAttsPrompt).toContain("Implement attachment inlining.");
    expect(taskAttsPrompt).toContain(
      `\`mockup.png\` (id: \`${binaryImg.id}\`, image/png, ${String(binaryImg.size)} bytes) — inspect with \`get_attachment({ id: "${binaryImg.id}" })\``,
    );
    expect(taskAttsPrompt).toContain(
      `\`huge.log\` (id: \`${hugeLog.id}\`, text/plain, ${String(hugeLog.size)} bytes, too large to inline (32768-byte limit)) — inspect with \`get_attachment({ id: "${hugeLog.id}" })\``,
    );
    expect(taskAttsPrompt).not.toContain("L".repeat(200));
    expect(taskAttsPrompt).not.toContain("## Umbrella Task Attachments");

    // 3. Umbrella + child tasks: child launched from umbrella receives both its own and umbrella's attachments.
    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella with plan" }),
      })
    ).json<Task>();
    const umbrellaPlan = await (
      await request(`/api/tasks/${umbrella.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "umbrella-plan.md",
          mimeType: "text/markdown",
          content: "# Umbrella Plan\n\nShared architecture decisions.\n",
        }),
      })
    ).json<{ id: string; size: number }>();
    const umbrellaPdf = await (
      await request(`/api/tasks/${umbrella.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "diagram.pdf",
          mimeType: "application/pdf",
          data: "JVBERi0xLjQ=",
        }),
      })
    ).json<{ id: string; size: number }>();

    const childWithOwnAtt = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child task with own attachment",
        }),
      })
    ).json<Task>();
    const childNote = await (
      await request(`/api/tasks/${childWithOwnAtt.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "child-notes.txt",
          mimeType: "text/plain",
          content: "Specific child implementation detail.",
        }),
      })
    ).json<{ id: string; size: number }>();

    const childDirect = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child task launched standalone",
        }),
      })
    ).json<Task>();

    mockState.launchThreadId = "thread-umbrella-att";
    const startUmbrella = await (
      await request(`/api/tasks/${umbrella.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      })
    ).json<{ run: AgentRun; code: string }>();
    const umbrellaLaunchPrompt = lastLaunchPrompt();
    expect(umbrellaLaunchPrompt).toContain("## Attachments");
    expect(umbrellaLaunchPrompt).toContain("Shared architecture decisions.");
    expect(umbrellaLaunchPrompt).not.toContain("## Umbrella Task Attachments");

    await callMcpTool("report_t3_git_metadata", {
      taskId: startUmbrella.code,
      runId: startUmbrella.run.id,
      threadId: "thread-umbrella-att",
      metadata: {
        branch: `bitig/${startUmbrella.code}`,
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/umbrella",
        dirty: false,
      },
    });

    mockState.launchThreadId = "thread-child-att";
    const startChildRes = await callMcpTool("start_t3_thread", {
      taskId: childWithOwnAtt.id,
      parentTaskId: startUmbrella.code,
    });
    expect(startChildRes.isError).toBeUndefined();
    const childLaunchPrompt = lastLaunchPrompt();
    expect(childLaunchPrompt).toContain("## Attachments");
    expect(childLaunchPrompt).toContain(`### \`child-notes.txt\` (\`text/plain\`, ${String(childNote.size)} bytes, id: \`${childNote.id}\`)`);
    expect(childLaunchPrompt).toContain("Specific child implementation detail.");
    expect(childLaunchPrompt).toContain("## Umbrella Task");
    expect(childLaunchPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(childLaunchPrompt).toContain(`### \`umbrella-plan.md\` (\`text/markdown\`, ${String(umbrellaPlan.size)} bytes, id: \`${umbrellaPlan.id}\`)`);
    expect(childLaunchPrompt).toContain("Shared architecture decisions.");
    expect(childLaunchPrompt).toContain(
      `\`diagram.pdf\` (id: \`${umbrellaPdf.id}\`, application/pdf, ${String(umbrellaPdf.size)} bytes) — inspect with \`get_attachment({ id: "${umbrellaPdf.id}" })\``,
    );

    // 4. Explicit child launched directly (without parentTaskId) still gets umbrella attachments, without umbrella child-branch rules.
    mockState.launchThreadId = "thread-child-direct";
    expect(
      (
        await request(`/api/tasks/${childDirect.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const directChildPrompt = lastLaunchPrompt();
    expect(directChildPrompt).not.toContain("## Attachments");
    expect(directChildPrompt).not.toContain("## Umbrella Task\n");
    expect(directChildPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(directChildPrompt).toContain("Shared architecture decisions.");
    expect(directChildPrompt).toContain(`get_attachment({ id: "${umbrellaPdf.id}" })`);

    // 5. Fresh follow-up session also carries umbrella attachments.
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.launchThreadId = "thread-child-direct-fresh";
    const followUpRes = await request(`/api/tasks/${childDirect.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Please follow up on section 2 of the plan.",
        author: "emre",
        freshSession: true,
      }),
    });
    expect(followUpRes.status).toBe(201);
    const freshPrompt = lastLaunchPrompt();
    expect(freshPrompt).toContain("## Follow-Up Instruction (Fresh T3 Session)");
    expect(freshPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(freshPrompt).toContain("Shared architecture decisions.");
  });

  it("orchestrates parallel child batches via start_ready_children and start_t3_thread, enforces overlap/serial/cap/worktree gates, and resumes the umbrella once when all batch children end (#BIT-189)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "bitig" }),
    });

    // Configure project run settings: maxParallelChildren: 2, serialPaths: ["packages/storage-d1/migrations/**"]
    const putSettingsRes = await request(`/api/projects/${project.id}/run-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        maxParallelChildren: 2,
        serialPaths: ["packages/storage-d1/migrations/**"],
      }),
    });
    expect(putSettingsRes.status).toBe(200);

    const mcpApp = new Hono<AppEnv>();
    const config = parseConfig(env);
    mcpApp.use("*", async (c, next) => {
      c.set("config", config);
      c.set("orgId", DEFAULT_ORGANISATION_ID);
      c.set("orgRole", "owner");
      c.set("storage", new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID }));
      c.set("t3Fetch", createMockT3Fetch(mockState));
      await next();
    });
    mcpApp.route("/mcp", mcpRouter);

    async function callMcpTool(name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> {
      const res = await mcpApp.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "X-Bitig-Agent": "claude-umbrella",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      const dataLine = raw
        .split("\n")
        .find((line) => line.startsWith("data: "));
      const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    // BIT-1: Umbrella task
    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Parallel Umbrella" }),
      })
    ).json<Task>();

    // BIT-2: Disjoint child A (packages/core/**)
    const childA = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child A (core)",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childA.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["packages/core/**"],
        parallelSafe: true,
        reason: "Core domain changes",
      }),
    });

    // BIT-3: Overlapping with BIT-2 (packages/core/src/**)
    const childOverlap = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child Overlap (core/src)",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childOverlap.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["packages/core/src/**"],
        parallelSafe: true,
        reason: "Overlaps with Child A",
      }),
    });

    // BIT-4: Disjoint child B (packages/mcp-tools/**)
    const childB = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child B (mcp-tools)",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childB.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["packages/mcp-tools/**"],
        parallelSafe: true,
        reason: "MCP tool changes",
      }),
    });

    // BIT-5: Disjoint child C (apps/web/**) — exceeds cap of 2 when A and B are picked
    const childC = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child C (web)",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childC.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["apps/web/**"],
        parallelSafe: true,
        reason: "Web UI changes",
      }),
    });

    // BIT-6: Serial path child (packages/storage-d1/migrations/**) — must run alone
    const childSerial = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child Serial (migrations)",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childSerial.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["packages/storage-d1/migrations/0009.sql"],
        parallelSafe: true,
        reason: "D1 migration",
      }),
    });

    // BIT-7: Unprofiled child (no declared touches) — must run alone
    await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Child Unprofiled",
        parentId: umbrella.id,
      }),
    });

    // 1. Start umbrella BIT-1
    mockState.launchThreadIds = ["thread-umbrella"];
    const startUmbrellaRes = await request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startUmbrellaRes.status).toBe(201);
    const startedUmbrella = await startUmbrellaRes.json<{ run: AgentRun }>();
    await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-1",
      runId: startedUmbrella.run.id,
      threadId: "thread-umbrella",
      metadata: {
        branch: "bitig/BIT-1",
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/bit-1",
        dirty: false,
      },
    });

    // 2. Refusal gate on workspaceStrategy: "root" when parentTaskId is passed
    const rootRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
      workspaceStrategy: "root",
    });
    expect(rootRefusal.isError).toBe(true);
    expect(rootRefusal.text).toContain('workspaceStrategy: "worktree"');

    // 3. Call start_ready_children({ parentTaskId: "BIT-1" }) -> starts BIT-2 and BIT-4, skips BIT-3 (overlap), BIT-5/6/7 (cap)
    mockState.launchThreadIds = ["thread-child-a", "thread-child-b"];
    const batchOneRes = await callMcpTool("start_ready_children", {
      parentTaskId: "BIT-1",
    });
    expect(batchOneRes.isError, batchOneRes.text).toBeUndefined();
    const batchOne = JSON.parse(batchOneRes.text) as {
      started: { code: string; threadId: string; workspaceStrategy: string }[];
      skipped: { code: string; reason: string; blockingTaskCode?: string; overlappingPath?: string }[];
    };
    expect(batchOne.started.map((s) => ({ code: s.code, threadId: s.threadId }))).toEqual([
      { code: "BIT-2", threadId: "thread-child-a" },
      { code: "BIT-4", threadId: "thread-child-b" },
    ]);
    expect(batchOne.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "BIT-3",
          reason: "overlaps_picked",
          blockingTaskCode: "BIT-2",
          overlappingPath: "packages/core/src/**",
        }),
        expect.objectContaining({
          code: "BIT-5",
          reason: "cap_reached",
        }),
      ]),
    );

    // Verify agent_run_children has both BIT-2 and BIT-4 as running, and BIT-1 is waiting_subagent
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const childrenAfterStart = await store.listAgentRunChildren(umbrella.id);
    expect(childrenAfterStart).toEqual([
      expect.objectContaining({ parentTaskId: umbrella.id, childTaskId: childA.id, state: "running" }),
      expect.objectContaining({ parentTaskId: umbrella.id, childTaskId: childB.id, state: "running" }),
    ]);
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");

    // 4. Direct start_t3_thread refusals while BIT-2 and BIT-4 are running:
    //    - Cap refusal (maxParallelChildren is 2)
    const capRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-5",
      parentTaskId: "BIT-1",
    });
    expect(capRefusal.isError).toBe(true);
    expect(capRefusal.text).toContain("Parallel cap (2) reached");

    // Raise cap to 4 to test overlap, serial path, and no-touches refusals directly on start_t3_thread
    await request(`/api/projects/${project.id}/run-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        maxParallelChildren: 4,
        serialPaths: ["packages/storage-d1/migrations/**"],
      }),
    });

    const overlapRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(overlapRefusal.isError).toBe(true);
    expect(overlapRefusal.text).toContain("BIT-2");
    expect(overlapRefusal.text).toContain("packages/core/**");

    const serialRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-6",
      parentTaskId: "BIT-1",
    });
    expect(serialRefusal.isError).toBe(true);
    expect(serialRefusal.text).toContain("BIT-2");
    expect(serialRefusal.text).toContain("packages/storage-d1/migrations/**");

    const noTouchesRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-7",
      parentTaskId: "BIT-1",
    });
    expect(noTouchesRefusal.isError).toBe(true);
    expect(noTouchesRefusal.text).toContain("no declared touched paths");
    expect(noTouchesRefusal.text).toContain("BIT-2");

    // 5. Launch BIT-5 (disjoint apps/web/**) via start_t3_thread so 3 children (BIT-2, BIT-4, BIT-5) run in parallel!
    mockState.launchThreadIds = ["thread-child-c"];
    const startChildC = await callMcpTool("start_t3_thread", {
      taskId: "BIT-5",
      parentTaskId: "BIT-1",
    });
    expect(startChildC.isError).toBeUndefined();

    // Report git metadata on BIT-2 before completing it
    const runA = await store.getAgentRunByTaskId(childA.id);
    const reportGitRes = await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-2",
      runId: runA?.id,
      threadId: "thread-child-a",
      metadata: {
        branch: "feat/child-a",
        headSha: "1111111111111111111111111111111111111111",
        diffStat: { filesChanged: 2, insertions: 30, deletions: 4 },
      },
    });
    expect(reportGitRes.isError, reportGitRes.text).toBeUndefined();
    await callMcpTool("add_comment", {
      taskId: "BIT-2",
      author: "claude-child-a",
      body: "Completed Child A in packages/core.",
    });

    // 6. Complete BIT-2 while BIT-4 and BIT-5 are still running:
    //    Umbrella BIT-1 MUST NOT resume yet, and MUST remain waiting_subagent!
    const sendCountBeforeA = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const completeARes = await callMcpTool("complete_task", { id: "BIT-2" });
    expect(completeARes.isError).toBeUndefined();
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length).toBe(sendCountBeforeA);

    const umbrellaAfterA = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaAfterA?.state).toBe("waiting_subagent");
    expect(umbrellaAfterA?.waitingForTaskId).toBe(childB.id);

    // 7. Child B (BIT-4) sets needsHuman via MCP update_task while BIT-5 is still running:
    //    BIT-5 keeps running and BIT-1 STILL does not resume yet!
    const needsHumanBRes = await callMcpTool("update_task", {
      id: "BIT-4",
      needsHuman: "Need approval for new MCP parameter name",
    });
    expect(needsHumanBRes.isError).toBeUndefined();
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length).toBe(sendCountBeforeA);

    const umbrellaAfterB = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaAfterB?.state).toBe("waiting_subagent");
    expect(umbrellaAfterB?.waitingForTaskId).toBe(childC.id);

    // 8. Child C (BIT-5) fails on T3: now ALL 3 children in the batch have ended (done, needs_human, failed).
    //    Reconciling live runs resumes BIT-1 ONCE with a single batch message listing all 3 children!
    mockState.threadList = [
      {
        threadId: "thread-umbrella",
        projectId: "t3-proj-bitig",
        status: "completed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-child-c",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];
    const runsAfterBatch = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const umbrellaAfterBatch = runsAfterBatch.runs.find((r) => r.taskId === umbrella.id);
    expect(umbrellaAfterBatch?.state).toBe("working");
    expect(umbrellaAfterBatch?.waitingForTaskId).toBeUndefined();

    const sendCallsAfterBatch = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCallsAfterBatch.length).toBe(sendCountBeforeA + 1);
    const batchMessage = String(sendCallsAfterBatch.at(-1)?.arguments.message);
    expect(batchMessage).toContain(
      "All 3 child tasks in the batch you started from BIT-1 have ended: BIT-2 (done), BIT-4 (needs_human), BIT-5 (failed).",
    );
    expect(batchMessage).toContain("### #BIT-2: Child A (core) (done)");
    expect(batchMessage).toContain("- Branch: `feat/child-a`");
    expect(batchMessage).toContain("- Head commit: `1111111111111111111111111111111111111111`");
    expect(batchMessage).toContain("- Diff stat: 2 files changed (+30 / -4)");
    expect(batchMessage).toContain("Completed Child A in packages/core.");
    expect(batchMessage).toContain("### #BIT-4: Child B (mcp-tools) (needs_human)");
    expect(batchMessage).toContain("- Needs human: Need approval for new MCP parameter name");
    expect(batchMessage).toContain("### #BIT-5: Child C (web) (failed)");

    // Verify agent_run_children records all 3 children's terminal states and BIT-2's git metadata
    const finalChildren = await store.listAgentRunChildren(umbrella.id);
    expect(finalChildren).toEqual([
      expect.objectContaining({
        childTaskId: childA.id,
        state: "done",
        branch: "feat/child-a",
        headSha: "1111111111111111111111111111111111111111",
      }),
      expect.objectContaining({
        childTaskId: childB.id,
        state: "needs_human",
      }),
      expect.objectContaining({
        childTaskId: childC.id,
        state: "failed",
      }),
    ]);
  });

  it("gates child launches on clean umbrella git metadata, branches child worktrees from the umbrella branch, flags out-of-bounds touched paths in task-order resume messages, and records child merges via report_child_merge (#BIT-190)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "bitig" }),
    });

    const mcpApp = new Hono<AppEnv>();
    const config = parseConfig(env);
    mcpApp.use("*", async (c, next) => {
      c.set("config", config);
      c.set("orgId", DEFAULT_ORGANISATION_ID);
      c.set("orgRole", "owner");
      c.set("storage", new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID }));
      c.set("t3Fetch", createMockT3Fetch(mockState));
      await next();
    });
    mcpApp.route("/mcp", mcpRouter);

    async function callMcpTool(name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> {
      const res = await mcpApp.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "X-Bitig-Agent": "claude-umbrella",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      const dataLine = raw
        .split("\n")
        .find((line) => line.startsWith("data: "));
      const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    // BIT-1: Umbrella task
    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella Integration" }),
      })
    ).json<Task>();

    // BIT-2: Created first, but given order: 20 so it sorts AFTER BIT-3 in task order
    const childTwo = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child Two (order 20, leaves declared paths)",
          parentId: umbrella.id,
          order: 20,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childTwo.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["packages/core/src/**"],
        parallelSafe: true,
        reason: "Core domain only",
      }),
    });

    // BIT-3: Created second, but given order: 10 so it sorts FIRST in task order
    const childThree = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child Three (order 10, stays inside declared paths)",
          parentId: umbrella.id,
          order: 10,
        }),
      })
    ).json<Task>();
    await request(`/api/tasks/${childThree.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: ["apps/web/src/**"],
        parallelSafe: true,
        reason: "Web UI only",
      }),
    });

    // 1. Start umbrella BIT-1
    mockState.launchThreadIds = ["thread-umbrella"];
    const startUmbrellaRes = await request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startUmbrellaRes.status).toBe(201);
    const umbrellaLaunchBody = await startUmbrellaRes.json<{ run: AgentRun }>();
    const umbrellaLaunchCall = mockState.toolCalls.findLast((c) => c.name === "t3_thread_launch");
    expect(umbrellaLaunchCall?.arguments.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "HEAD",
    });
    expect(String(umbrellaLaunchCall?.arguments.message)).toContain("integration branch `bitig/BIT-1`");
    expect(String(umbrellaLaunchCall?.arguments.message)).toContain("report_child_merge");

    // 2. Child launch is refused until umbrella reports branch, headSha, and worktreePath
    const refusedBeforeMeta = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
    });
    expect(refusedBeforeMeta.isError).toBe(true);
    expect(refusedBeforeMeta.text).toContain("must report its git metadata");

    const refusedBatchBeforeMeta = await callMcpTool("start_ready_children", {
      parentTaskId: "BIT-1",
    });
    expect(refusedBatchBeforeMeta.isError).toBe(true);
    expect(refusedBatchBeforeMeta.text).toContain("must report its git metadata");

    // 3. Child launch is refused when umbrella reports uncommitted tracked changes (dirty: true)
    const reportDirty = await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-1",
      runId: umbrellaLaunchBody.run.id,
      threadId: "thread-umbrella",
      metadata: {
        branch: "bitig/BIT-1",
        headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        worktreePath: "/tmp/worktrees/bit-1",
        dirty: true,
      },
    });
    expect(reportDirty.isError).toBeUndefined();

    const refusedWhenDirty = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
    });
    expect(refusedWhenDirty.isError).toBe(true);
    expect(refusedWhenDirty.text).toContain("uncommitted tracked changes");

    // 4. Umbrella commits its work and reports clean git metadata (dirty: false)
    const reportClean = await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-1",
      runId: umbrellaLaunchBody.run.id,
      threadId: "thread-umbrella",
      metadata: {
        branch: "bitig/BIT-1",
        headSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        worktreePath: "/tmp/worktrees/bit-1",
        dirty: false,
      },
    });
    expect(reportClean.isError).toBeUndefined();

    // 5. Launch batch via start_ready_children: verifies workspaceStrategy baseRef, branch, startFromOrigin, and child prompt
    mockState.toolCalls.length = 0;
    mockState.launchThreadIds = ["thread-child-3", "thread-child-2"];
    const startBatchRes = await callMcpTool("start_ready_children", {
      parentTaskId: "BIT-1",
    });
    expect(startBatchRes.isError, startBatchRes.text).toBeUndefined();

    const childLaunchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
    expect(childLaunchCalls).toHaveLength(2);
    // Because BIT-3 has order 10 and BIT-2 has order 20, BIT-3 is launched first
    expect(childLaunchCalls[0]?.arguments).toMatchObject({
      title: "BIT-3 Child Three (order 10, stays inside declared paths)",
      workspaceStrategy: {
        type: "worktree",
        baseRef: "bitig/BIT-1",
        branch: "bitig/BIT-3",
        startFromOrigin: false,
      },
    });
    expect(String(childLaunchCalls[0]?.arguments.message)).toContain("on your own branch (`bitig/BIT-3`");
    expect(String(childLaunchCalls[0]?.arguments.message)).toContain("Stay inside your declared paths (`apps/web/src/**`)");
    expect(String(childLaunchCalls[0]?.arguments.message)).toContain("Do not merge and do not open a pull request");

    expect(childLaunchCalls[1]?.arguments).toMatchObject({
      title: "BIT-2 Child Two (order 20, leaves declared paths)",
      workspaceStrategy: {
        type: "worktree",
        baseRef: "bitig/BIT-1",
        branch: "bitig/BIT-2",
        startFromOrigin: false,
      },
    });
    expect(String(childLaunchCalls[1]?.arguments.message)).toContain("on your own branch (`bitig/BIT-2`");
    expect(String(childLaunchCalls[1]?.arguments.message)).toContain("Stay inside your declared paths (`packages/core/src/**`)");

    // 6. Complete BIT-2 first (which touched an out-of-bounds path in apps/worker/src/index.ts), then BIT-3 (in-bounds)
    const store = new T3D1Store(env.DB);
    const runChildTwo = await store.getAgentRunByTaskId(childTwo.id);
    const runChildThree = await store.getAgentRunByTaskId(childThree.id);

    await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-2",
      runId: runChildTwo?.id,
      threadId: "thread-child-2",
      metadata: {
        branch: "bitig/BIT-2",
        headSha: "2222222222222222222222222222222222222222",
        changedPaths: ["packages/core/src/domain/t3.ts", "apps/worker/src/index.ts"],
        diffStat: { filesChanged: 2, insertions: 20, deletions: 2 },
      },
    });
    await callMcpTool("complete_task", { id: "BIT-2" });

    await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-3",
      runId: runChildThree?.id,
      threadId: "thread-child-3",
      metadata: {
        branch: "bitig/BIT-3",
        headSha: "3333333333333333333333333333333333333333",
        changedPaths: ["apps/web/src/App.tsx"],
        diffStat: { filesChanged: 1, insertions: 10, deletions: 1 },
      },
    });
    await callMcpTool("complete_task", { id: "BIT-3" });

    // 7. Verify the resume message lists children in task order (BIT-3 order 10 first, then BIT-2 order 20)
    //    and flags BIT-2 for leaving its declared paths
    const resumeSendCall = mockState.toolCalls.findLast((c) => c.name === "t3_thread_send");
    const resumeMessage = String(resumeSendCall?.arguments.message);
    expect(resumeMessage).toContain(
      "All 2 child tasks in the batch you started from BIT-1 have ended: BIT-3 (done), BIT-2 (done).",
    );
    const idxBit3 = resumeMessage.indexOf("### #BIT-3:");
    const idxBit2 = resumeMessage.indexOf("### #BIT-2:");
    expect(idxBit3).toBeGreaterThan(-1);
    expect(idxBit2).toBeGreaterThan(idxBit3);
    expect(resumeMessage).toContain("- Warning — left declared paths (declared touches: `packages/core/src/**`): `apps/worker/src/index.ts` — merge with care");
    expect(resumeMessage).toContain('report_child_merge({ parentTaskId: "BIT-1", childTaskId: "<child-code>", mergedSha: "<sha>" })');
    expect(resumeMessage).toContain("removing that child's worktree and branch");

    // 8. Umbrella merges BIT-3 and BIT-2 in order and calls report_child_merge
    const mergeBit3Res = await callMcpTool("report_child_merge", {
      parentTaskId: "BIT-1",
      childTaskId: "BIT-3",
      mergedSha: "cccccccccccccccccccccccccccccccccccccccc",
    });
    expect(mergeBit3Res.isError, mergeBit3Res.text).toBeUndefined();
    const mergeBit3Payload = JSON.parse(mergeBit3Res.text) as {
      parentTaskId: string;
      childTaskId: string;
      child: { mergedSha: string; mergedAt: string };
    };
    expect(mergeBit3Payload.child.mergedSha).toBe("cccccccccccccccccccccccccccccccccccccccc");
    expect(mergeBit3Payload.child.mergedAt).toBeTruthy();

    const mergeBit2Res = await callMcpTool("report_child_merge", {
      parentTaskId: "BIT-1",
      childTaskId: "BIT-2",
      mergedSha: "dddddddddddddddddddddddddddddddddddddddd",
    });
    expect(mergeBit2Res.isError, mergeBit2Res.text).toBeUndefined();

    const storedChildren = await store.listAgentRunChildren(umbrella.id);
    expect(storedChildren).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          childTaskId: childThree.id,
          state: "done",
          branch: "bitig/BIT-3",
          mergedSha: "cccccccccccccccccccccccccccccccccccccccc",
        }),
        expect.objectContaining({
          childTaskId: childTwo.id,
          state: "done",
          branch: "bitig/BIT-2",
          mergedSha: "dddddddddddddddddddddddddddddddddddddddd",
        }),
      ]),
    );
  });
  describe("host folder registration (BIT-148)", () => {
    const FOLDER = "/var/www/acme";
    const PROJECT_TOOLS = new Set(["t3_project_list", "t3_project_create", "t3_project_delete"]);

    async function createProject(name: string, key: string): Promise<Project> {
      const res = await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, key }),
      });
      expect(res.status).toBe(201);
      return res.json<Project>();
    }

    function registerFolder(projectId: string, body: unknown, headers?: Record<string, string>): Promise<Response> {
      return request(`/api/t3/projects/${projectId}/host-folder`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    }

    function unregisterFolder(projectId: string, query = "", headers?: Record<string, string>): Promise<Response> {
      return request(`/api/t3/projects/${projectId}/host-folder${query}`, { method: "DELETE", headers: { ...headers } });
    }

    function checkFolder(body: unknown, headers?: Record<string, string>): Promise<Response> {
      return request("/api/t3/host-folders/check", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    }

    function projectToolCalls(): RecordedToolCall[] {
      return mockState.toolCalls.filter((call) => PROJECT_TOOLS.has(call.name));
    }

    /** A personal access token for a member of the default organisation with the given role. */
    async function memberAuthHeader(role: OrganisationRole, platformAdmin = false): Promise<string> {
      const user = await new D1UserStore(env.DB).create({
        email: `${role}-${defaultIdGenerator()}@bitig.test`,
        username: `${role}${String(Date.now())}`,
        displayName: `Org ${role}`,
      });
      if (platformAdmin) await new D1UserStore(env.DB).update(user.id, { platformRole: "admin" });
      await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
      const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
      await new D1AccessTokenStore(env.DB).create({
        userId: user.id,
        orgId: DEFAULT_ORGANISATION_ID,
        name: `${role} token`,
        tokenHash: await sha256Hex(rawToken),
        prefix: rawToken.slice(0, 8),
      });
      return `Bearer ${rawToken}`;
    }

    beforeEach(() => {
      mockState.remoteProjects = [];
    });

    it("registers an existing folder with an explicit workspaceRoot and links it", async () => {
      await connectT3Host();
      const project = await createProject("Acme", "ACM");

      const res = await registerFolder(project.id, { workspaceRoot: `${FOLDER}/` });
      expect(res.status).toBe(201);
      const body = await res.json<{ mapping: T3ProjectMapping; created: boolean }>();
      expect(body.created).toBe(true);
      expect(body.mapping).toMatchObject({ projectId: project.id, t3ProjectId: "t3-proj-1", t3ProjectTitle: "Acme" });

      const create = projectToolCalls().find((call) => call.name === "t3_project_create");
      // The trailing slash is normalised; createWorkspaceRootIfMissing is never sent.
      expect(create?.arguments).toEqual({ title: "Acme", workspaceRoot: FOLDER });
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toMatchObject({ t3ProjectId: "t3-proj-1" });
    });

    it("makes retries idempotent without registering the folder twice", async () => {
      await connectT3Host();
      const project = await createProject("Retry", "RTY");

      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      const retry = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(retry.status).toBe(200);
      expect((await retry.json<{ created: boolean }>()).created).toBe(false);

      expect(projectToolCalls().filter((call) => call.name === "t3_project_create")).toHaveLength(1);
      expect(mockState.remoteProjects).toHaveLength(1);
      const mappings = await new T3D1Store(env.DB).listProjectMappings();
      expect(mappings.filter((mapping) => mapping.t3ProjectId === "t3-proj-1")).toHaveLength(1);
    });

    it("links a folder T3 already registered but no Bitig project uses, e.g. after a failed save", async () => {
      await connectT3Host();
      const project = await createProject("Recovered", "REC");
      mockState.remoteProjects = [{ id: "t3-existing", title: "acme", workspaceRoot: FOLDER }];

      const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(200);
      const body = await res.json<{ mapping: T3ProjectMapping; created: boolean }>();
      expect(body).toMatchObject({ created: false, mapping: { t3ProjectId: "t3-existing" } });
      expect(projectToolCalls().some((call) => call.name === "t3_project_create")).toBe(false);
    });

    it("finds an existing registration beyond the first page of T3 projects", async () => {
      await connectT3Host();
      const project = await createProject("Paged", "PGD");
      mockState.remoteProjects = Array.from({ length: 150 }, (_, index) => ({
        id: `t3-${String(index)}`,
        title: `p${String(index)}`,
        workspaceRoot: `/var/www/p${String(index)}`,
      }));

      const res = await registerFolder(project.id, { workspaceRoot: "/var/www/p140" });
      expect(res.status).toBe(200);
      expect((await res.json<{ mapping: T3ProjectMapping }>()).mapping.t3ProjectId).toBe("t3-140");
      expect(projectToolCalls().filter((call) => call.name === "t3_project_list")).toHaveLength(2);
    });

    it("rejects a folder already linked to another Bitig project", async () => {
      await connectT3Host();
      const first = await createProject("First", "FST");
      const second = await createProject("Second", "SCD");
      expect((await registerFolder(first.id, { workspaceRoot: FOLDER })).status).toBe(201);

      const res = await registerFolder(second.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(409);
      const body = await res.json<{ error: string; message: string }>();
      expect(body.error).toBe("folder_mapped_to_other_project");
      expect(body.message).toContain('"First"');
      expect(await new T3D1Store(env.DB).getProjectMapping(second.id)).toBeUndefined();
    });

    it("rejects registering a second folder for an already linked project", async () => {
      await connectT3Host();
      const project = await createProject("Linked", "LNK");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

      const res = await registerFolder(project.id, { workspaceRoot: "/var/www/other" });
      expect(res.status).toBe(409);
      expect((await res.json<{ error: string }>()).error).toBe("project_already_mapped");
      expect(projectToolCalls().filter((call) => call.name === "t3_project_create")).toHaveLength(1);
    });

    it("reports a missing folder with an actionable error and saves no mapping", async () => {
      await connectT3Host();
      const project = await createProject("Missing", "MSG");
      mockState.toolErrors = {
        t3_project_create: JSON.stringify({
          _tag: "OrchestratorMcpFailure",
          code: "invalid_request",
          message: "Workspace root /var/www/acme does not exist.",
        }),
      };

      const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(422);
      const body = await res.json<{ error: string; message: string }>();
      expect(body.error).toBe("t3_rejected");
      expect(body.message).toContain("does not exist");
      expect(body.message).toContain("Check that the folder exists on the host");
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
    });

    it("tells the owner to reconnect with full access when T3 denies project changes", async () => {
      await connectT3Host();
      const project = await createProject("Denied", "DND");
      mockState.toolErrors = {
        t3_project_create: JSON.stringify({
          _tag: "OrchestratorMcpFailure",
          code: "capability_denied",
          message: "Changing projects or environment settings needs a live full-access/default calling thread or a full-access client.",
        }),
      };

      const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(502);
      const body = await res.json<{ error: string; message: string }>();
      expect(body.error).toBe("t3_access_denied");
      expect(body.message).toContain("Reconnect the T3 host with full access");
    });

    it("reports an offline host and saves no mapping", async () => {
      await connectT3Host();
      const project = await createProject("Offline", "OFL");
      mockState.failMcpConnection = true;

      const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(503);
      const body = await res.json<{ error: string; message: string }>();
      expect(body.error).toBe("host_offline");
      expect(body.message).toContain("Check that T3 is running");
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
    });

    it("asks the owner to connect a host first when none is connected", async () => {
      const project = await createProject("No host", "NHS");
      const res = await registerFolder(project.id, { workspaceRoot: FOLDER });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("No T3 Code host is connected");
    });

    it.each([
      "www/acme",
      "../acme",
      "--upload-pack=touch /tmp/x",
      "/var/www/-rf",
      "/var/www/../etc",
      "/var/www/acme\nrm",
      "~",
      "/",
      "",
    ])("rejects the invalid path %j before calling T3", async (workspaceRoot) => {
      await connectT3Host();
      const project = await createProject("Invalid", "INV");

      const res = await registerFolder(project.id, { workspaceRoot });
      expect(res.status).toBe(400);
      expect((await res.json<{ error: string }>()).error).toBe("validation_error");
      expect((await checkFolder({ workspaceRoot })).status).toBe(400);
      expect(projectToolCalls()).toHaveLength(0);
    });

    it("rejects createWorkspaceRootIfMissing and other unknown fields", async () => {
      await connectT3Host();
      const project = await createProject("Strict", "STR");
      const res = await registerFolder(project.id, { workspaceRoot: FOLDER, createWorkspaceRootIfMissing: true });
      expect(res.status).toBe(400);
      expect(projectToolCalls()).toHaveLength(0);
    });

    it("returns 404 for an unknown Bitig project", async () => {
      await connectT3Host();
      const res = await registerFolder(defaultIdGenerator(), { workspaceRoot: FOLDER });
      expect(res.status).toBe(404);
      expect(projectToolCalls()).toHaveLength(0);
    });

    it.each<OrganisationRole>(["editor", "viewer"])("refuses %s callers on every host folder route", async (role) => {
      await connectT3Host();
      const project = await createProject("Owner only", "OWN");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      const callsBefore = projectToolCalls().length;
      const Authorization = await memberAuthHeader(role);

      expect((await registerFolder(project.id, { workspaceRoot: "/var/www/b" }, { Authorization })).status).toBe(403);
      expect((await unregisterFolder(project.id, "", { Authorization })).status).toBe(403);
      expect((await checkFolder({ workspaceRoot: FOLDER }, { Authorization })).status).toBe(403);
      expect(projectToolCalls()).toHaveLength(callsBefore);
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeDefined();
    });

    it.each([
      { role: "viewer", platformAdmin: false },
      { role: "editor", platformAdmin: false },
      { role: "editor", platformAdmin: true },
    ] as const)("denies host and project administration for $role (platform admin: $platformAdmin) across REST and MCP", async ({ role, platformAdmin }) => {
      await connectT3Host();
      const project = await createProject("Permission boundary", "PER");
      const bundle = await (await request(`/api/projects/${project.id}/export`)).json<unknown>();
      const Authorization = await memberAuthHeader(role, platformAdmin);
      const callsBefore = mockState.toolCalls.length;
      const writes = [
        { path: "/api/t3/oauth/start", method: "POST", body: { mcpUrl: T3_MCP_URL } },
        { path: "/api/t3/oauth/start", method: "POST", body: { mcpUrl: T3_MCP_URL, hostId: "default" } },
        { path: "/api/t3/hosts/default", method: "PATCH", body: { label: "Hijack" } },
        { path: "/api/t3/hosts/default", method: "DELETE" },
        { path: "/api/t3/connection", method: "DELETE" },
        { path: `/api/t3/mappings/${project.id}`, method: "PUT", body: { t3ProjectId: "t3-proj-1", t3ProjectTitle: "Hijack" } },
        { path: `/api/t3/mappings/${project.id}`, method: "DELETE" },
        { path: "/api/projects", method: "POST", body: { name: "Forbidden" } },
        { path: `/api/projects/${project.id}`, method: "DELETE" },
        { path: "/api/projects/import", method: "POST", body: bundle },
      ];
      for (const write of writes) {
        const response = await request(write.path, {
          method: write.method, headers: { Authorization, "Content-Type": "application/json" },
          ...(write.body !== undefined ? { body: JSON.stringify(write.body) } : {}),
        });
        expect(response.status, `${role} ${write.method} ${write.path}`).toBe(403);
      }
      for (const [name, args] of [
        ["create_project", { name: "Forbidden" }],
        ["delete_project", { id: project.id }],
      ] as const) {
        const response = await request("/mcp", {
          method: "POST", headers: { Authorization, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        });
        expect(await response.text()).toContain("owner role required");
      }
      expect(mockState.toolCalls).toHaveLength(callsBefore);
      const status = await request("/api/t3/hosts/default", { headers: { Authorization } });
      expect(status.status).toBe(200);
      const statusText = await status.text();
      expect(statusText).not.toContain("encryptedAccessToken");
      expect(statusText).not.toContain("tokenIv");
      expect(statusText).not.toContain("t3-secret-bearer-token-value");
      expect((await request(`/api/projects/${project.id}`, { headers: { Authorization } })).status).toBe(200);
    });

    it("allows members to execute mapped projects and blocks viewers from MCP launch", async () => {
      await connectT3Host();
      const project = await createProject("Member execution", "MEM");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      const Authorization = await memberAuthHeader("editor");
      const taskResponse = await request("/api/tasks", {
        method: "POST", headers: { Authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Member task" }),
      });
      expect(taskResponse.status).toBe(201);
      const task = await taskResponse.json<Task>();
      expect((await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST", headers: { Authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      })).status).toBe(201);
      expect((await request(`/api/t3/capabilities?taskId=${task.id}`, { headers: { Authorization } })).status).toBe(200);
      const viewer = await memberAuthHeader("viewer");
      const callsBefore = mockState.toolCalls.length;
      const response = await request("/mcp", {
        method: "POST", headers: { Authorization: viewer, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "start_t3_thread", arguments: { taskId: task.id } } }),
      });
      expect(await response.text()).toContain("editor role required");
      expect(mockState.toolCalls).toHaveLength(callsBefore);
      expect((await request(`/api/t3/connection?hostId=default`, { method: "DELETE" })).status).toBe(409);
      expect((await request(`/api/t3/mappings/${project.id}`, { method: "DELETE" })).status).toBe(409);
      expect((await request(`/api/projects/${project.id}`, { method: "DELETE" })).status).toBe(409);

      // Nonmember / owner of another organisation cannot inspect or mutate this organisation's hosts, projects, or runs.
      const outsider = await new D1UserStore(env.DB).create({
        email: `outsider-${defaultIdGenerator()}@bitig.test`,
        username: `outsider${String(Date.now())}`,
        displayName: "Outsider Owner",
      });
      const otherOrg = await new D1OrganisationStore(env.DB).create(
        {
          name: "Other Org",
          slug: `other-${String(Date.now())}`,
        },
        outsider.id,
      );
      const rawOutsiderToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
      await new D1AccessTokenStore(env.DB).create({
        userId: outsider.id,
        orgId: otherOrg.id,
        name: "outsider owner token",
        tokenHash: await sha256Hex(rawOutsiderToken),
        prefix: rawOutsiderToken.slice(0, 8),
      });
      const outsiderAuth = `Bearer ${rawOutsiderToken}`;
      expect((await request("/api/t3/hosts/default", { headers: { Authorization: outsiderAuth } })).status).toBe(404);
      expect((await request("/api/t3/hosts/default", {
        method: "PATCH",
        headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Cross-org hijack" }),
      })).status).toBe(404);
      expect((await request(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
        body: JSON.stringify({ hostId: "default", t3ProjectId: "t3-proj-1", t3ProjectTitle: "Hijack" }),
      })).status).toBe(404);
      expect((await request(`/api/tasks/${task.id}/t3-run`, { headers: { Authorization: outsiderAuth } })).status).toBe(404);
      expect((await request("/api/t3/hosts", {
        headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
      })).status).toBe(404);
    });

    it("refuses unauthenticated callers", async () => {
      const res = await app.request(
        `${BASE_URL}/api/t3/host-folders/check`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceRoot: FOLDER }) },
        env,
      );
      expect(res.status).toBe(401);
      expect(projectToolCalls()).toHaveLength(0);
    });

    it("unregisters only through t3_project_delete and removes the link", async () => {
      await connectT3Host();
      const project = await createProject("Detach", "DTC");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      mockState.toolCalls = [];

      const res = await unregisterFolder(project.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ unregistered: true });
      // Bitig never touches host files: the only change it asks of T3 is deleting the project
      // record, which T3 documents as leaving the folder on disk.
      expect(mockState.toolCalls.map((call) => call.name)).toEqual(["t3_project_list", "t3_project_delete"]);
      expect(mockState.toolCalls[1]?.arguments).toEqual({ projectId: "t3-proj-1" });
      expect(mockState.remoteProjects).toHaveLength(0);
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();

      const again = await unregisterFolder(project.id);
      expect(await again.json()).toEqual({ unregistered: false });
    });

    it("passes force only when asked and validates the flag", async () => {
      await connectT3Host();
      const project = await createProject("Force", "FRC");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

      expect((await unregisterFolder(project.id, "?force=yes")).status).toBe(400);
      expect((await unregisterFolder(project.id, "?force=true")).status).toBe(200);
      const remove = mockState.toolCalls.find((call) => call.name === "t3_project_delete");
      expect(remove?.arguments).toEqual({ projectId: "t3-proj-1", force: true });
    });

    it("only removes the link when the T3 project is already gone", async () => {
      await connectT3Host();
      const project = await createProject("Gone", "GNE");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      mockState.remoteProjects = [];

      expect((await unregisterFolder(project.id)).status).toBe(200);
      expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
      expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toBeUndefined();
    });

    it("refuses to unregister while a session is active", async () => {
      await connectT3Host();
      const project = await createProject("Busy", "BSY");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);
      const task = await (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title: "Running" }),
        })
      ).json<Task>();
      const store = new T3D1Store(env.DB);
      await store.saveAgentRun({
        id: defaultIdGenerator(),
        taskId: task.id,
        t3ProjectId: "t3-proj-1",
        threadId: "thread-busy",
        state: "working",
        startedAt: Date.now(),
        updatedAt: Date.now(),
      });

      const res = await unregisterFolder(project.id);
      expect(res.status).toBe(409);
      expect((await res.json<{ error: string }>()).error).toBe("project_busy");
      expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
      expect(await store.getProjectMapping(project.id)).toBeDefined();
    });

    it("refuses to unregister a T3 project another Bitig project also uses", async () => {
      await connectT3Host();
      const first = await createProject("Shared A", "SHA");
      const second = await createProject("Shared B", "SHB");
      expect((await registerFolder(first.id, { workspaceRoot: FOLDER })).status).toBe(201);
      // A link made before #BIT-148 through the plain mapping route.
      await new T3D1Store(env.DB).upsertProjectMapping({ projectId: second.id, t3ProjectId: "t3-proj-1", t3ProjectTitle: "Acme" });

      const res = await unregisterFolder(first.id);
      expect(res.status).toBe(409);
      expect((await res.json<{ error: string }>()).error).toBe("t3_project_shared");
      expect(projectToolCalls().some((call) => call.name === "t3_project_delete")).toBe(false);
    });

    it("checks whether a folder is registered and which project uses it", async () => {
      await connectT3Host();
      const project = await createProject("Checked", "CHK");
      expect((await registerFolder(project.id, { workspaceRoot: FOLDER })).status).toBe(201);

      const registered = await checkFolder({ workspaceRoot: FOLDER });
      expect(registered.status).toBe(200);
      expect(await registered.json()).toEqual({
        workspaceRoot: FOLDER,
        t3Project: { id: "t3-proj-1", title: "Checked" },
        mappedProjectId: project.id,
      });

      const unregistered = await checkFolder({ workspaceRoot: "~/www/new" });
      expect(await unregistered.json()).toEqual({ workspaceRoot: "~/www/new" });
    });
  });
  describe("OAuth scope request (BIT-148)", () => {
    it("requests every scope the host advertises, preferring the protected resource's list", () => {
      expect(
        resolveT3OAuthScope({ scopes_supported: ["orchestration:read", "orchestration:operate"] }, {}),
      ).toBe("orchestration:read orchestration:operate");
      expect(resolveT3OAuthScope({ scopes_supported: ["a"] }, { scopes_supported: ["b"] })).toBe("a");
      expect(resolveT3OAuthScope({}, { scopes_supported: ["b", "b", "c"] })).toBe("b c");
    });

    it("falls back to mcp:tools and drops invalid scope tokens", () => {
      expect(resolveT3OAuthScope(null, null)).toBe("mcp:tools");
      expect(resolveT3OAuthScope({ scopes_supported: "orchestration:read" }, {})).toBe("mcp:tools");
      expect(resolveT3OAuthScope({ scopes_supported: [] }, { scopes_supported: [] })).toBe("mcp:tools");
      expect(
        resolveT3OAuthScope({ scopes_supported: ["ok", "has space", 'quo"te', "back\\slash", 7, "x".repeat(201)] }, {}),
      ).toBe("ok");
    });

    it("puts the advertised scopes in the authorization URL", async () => {
      mockState.resourceScopes = ["orchestration:read", "orchestration:operate"];
      const startRes = await request("/api/t3/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcpUrl: T3_MCP_URL }),
      });
      expect(startRes.status).toBe(200);
      const { authorizationUrl } = await startRes.json<{ authorizationUrl: string }>();
      expect(new URL(authorizationUrl).searchParams.get("scope")).toBe("orchestration:read orchestration:operate");
    });
  });

  describe("offline queueing and single-flight reconnect dispatch (#BIT-161)", () => {
    async function setupMappedProjectAndTask(title = "Offline queued task"): Promise<{ project: Project; task: Task }> {
      const project = await (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Bitig", key: "BIT" }),
        })
      ).json<Project>();
      await request(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
      const task = await (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
      return { project, task };
    }

    it("queues an approved launch and follow-up replies while the host is unreachable, then dispatches once in order on reconnect", async () => {
      await connectT3Host();
      const { task } = await setupMappedProjectAndTask("Queue launch & replies");

      // Host goes offline before launch
      mockState.failMcpConnection = true;

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceStrategy: "worktree",
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
        }),
      });
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun; task: Task }>();
      expect(launched.run.state).toBe("queued");
      expect(launched.run.threadId).toBe(`queued:${launched.run.id}`);
      expect(launched.task.status).toBe("in_progress");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);

      // Queue two follow-up replies while still offline
      const reply1Res = await request(`/api/tasks/${task.id}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "First queued follow-up", author: "emre" }),
      });
      expect(reply1Res.status).toBe(201);
      const reply1 = await reply1Res.json<{ comment: { id: string }; run: AgentRun }>();
      expect(reply1.run.state).toBe("queued");

      const comment2Res = await request(`/api/tasks/${task.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Second queued comment", author: "emre" }),
      });
      expect(comment2Res.status).toBe(201);
      const comment2 = await comment2Res.json<{ id: string }>();

      // Live status while still offline keeps state = "queued"
      const stillOffline = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(stillOffline.run?.state).toBe("queued");

      // Host comes back online: concurrent dispatch + live status calls must launch at most once
      mockState.failMcpConnection = false;
      const [dispatchRes, liveRes] = await Promise.all([
        request(`/api/tasks/${task.id}/t3-run/dispatch`, { method: "POST" }),
        request(`/api/tasks/${task.id}/t3-run`),
      ]);
      expect(dispatchRes.status).toBe(200);
      expect(liveRes.status).toBe(200);
      const dispatched = await dispatchRes.json<T3TaskRunLiveResponse>();
      expect(dispatched.run?.state).toBe("working");
      expect(dispatched.run?.threadId).toBe("thread-abc-123");

      const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
      expect(launchCalls).toHaveLength(1);
      expect(launchCalls[0]?.arguments).toMatchObject({
        projectId: "t3-proj-bitig",
        clientRequestId: "BIT-1",
      });

      const sendCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
      expect(sendCalls).toHaveLength(2);
      expect(String(sendCalls[0]?.arguments.message)).toContain("First queued follow-up");
      expect(String(sendCalls[1]?.arguments.message)).toContain("Second queued comment");
      expect(String(sendCalls[0]?.arguments.clientRequestId)).toContain(reply1.comment.id);
      expect(String(sendCalls[1]?.arguments.clientRequestId)).toContain(comment2.id);

      // Calling dispatch again is a no-op and never re-launches
      const secondDispatch = await (
        await request(`/api/tasks/${task.id}/t3-run/dispatch`, { method: "POST" })
      ).json<T3TaskRunLiveResponse>();
      expect(secondDispatch.run?.state).toBe("working");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(2);
    });

    it("queues a launch when the OAuth token is expired and dispatches automatically upon OAuth callback reconnect", async () => {
      await connectT3Host();
      await env.DB.prepare("UPDATE t3_connections SET expires_at = ?").bind(Date.now() - 60_000).run();
      const { task } = await setupMappedProjectAndTask("Expired token queue");

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun }>();
      expect(launched.run.state).toBe("queued");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);

      // Reconnect OAuth with a valid token: callback drains the queued launch immediately
      mockState.expiresInSeconds = 3600;
      await connectT3Host();

      const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
      expect(launchCalls).toHaveLength(1);
      expect(launchCalls[0]?.arguments.clientRequestId).toBe("BIT-1");

      const live = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(live.run?.state).toBe("working");
      expect(live.run?.threadId).toBe("thread-abc-123");
    });

    it("cancels a queued run while offline and does not dispatch it when the host later reconnects", async () => {
      await connectT3Host();
      const { task } = await setupMappedProjectAndTask("Cancel while queued");
      mockState.failMcpConnection = true;

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(launchRes.status).toBe(201);
      expect((await launchRes.json<{ run: AgentRun }>()).run.state).toBe("queued");

      const stopRes = await request(`/api/tasks/${task.id}/t3-run/stop`, { method: "POST" });
      expect(stopRes.status).toBe(200);
      const stopped = await stopRes.json<T3TaskRunLiveResponse>();
      expect(stopped.run?.state).toBe("stopped");

      // Reconnect host and check runs + live status: cancelled run must not launch
      mockState.failMcpConnection = false;
      await request("/api/t3/runs");
      const afterReconnect = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(afterReconnect.run?.state).toBe("stopped");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);
    });
  });

  describe("explicit /t3 run human comment commands & scoped launch permissions (#BIT-166)", () => {
    async function createProjectAndMap(name = "Bitig", key = "BIT"): Promise<Project> {
      const project = await (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, key }),
        })
      ).json<Project>();
      await request(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
      return project;
    }

    async function createTask(projectId: string, body: Record<string, unknown>): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, ...body }),
      });
      expect(res.status).toBe(201);
      return res.json<Task>();
    }

    it("launches a T3 thread with scoped parameters from an authenticated human /t3 run comment and via POST /:id/t3-run", async () => {
      await connectT3Host();
      const project = await createProjectAndMap();
      const task = await createTask(project.id, { title: "Launch from comment" });

      const commentRes = await request(`/api/tasks/${task.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: "/t3 run model=prov-claude::claude-opus-4-7 worktree scope=approval-required\nFocus on security gates.",
          author: "emre",
        }),
      });
      expect(commentRes.status).toBe(201);

      const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
      expect(launchCalls).toHaveLength(1);
      expect(launchCalls[0]?.arguments).toMatchObject({
        projectId: "t3-proj-bitig",
        title: "BIT-1 Launch from comment",
        clientRequestId: "BIT-1",
        workspaceStrategy: { type: "worktree", baseRef: "HEAD" },
        modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
        runtimeMode: "approval-required",
      });

      const store = new T3D1Store(env.DB);
      const run = await store.getAgentRunByTaskId(task.id);
      expect(run).toMatchObject({
        taskId: task.id,
        threadId: "thread-abc-123",
        state: "working",
        workspaceStrategy: "worktree",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        startedBy: "emre",
      });
      const updatedTask = await (await request(`/api/tasks/${task.id}`)).json<Task>();
      expect(updatedTask.status).toBe("in_progress");

      // Direct POST /:id/t3-run also forwards runtimeMode
      const task2 = await createTask(project.id, { title: "Direct launch with scope" });
      mockState.launchThreadId = "thread-direct-scope";
      const directRes = await request(`/api/tasks/${task2.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceStrategy: "root",
          providerInstanceId: "prov-codex",
          model: "gpt-6-sol",
          runtimeMode: "auto-accept-edits",
        }),
      });
      expect(directRes.status).toBe(201);
      const latestLaunch = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
      expect(latestLaunch?.arguments).toMatchObject({
        projectId: "t3-proj-bitig",
        clientRequestId: "BIT-2",
        modelSelection: { instanceId: "prov-codex", model: "gpt-6-sol" },
        runtimeMode: "auto-accept-edits",
      });
      expect(latestLaunch?.arguments.workspaceStrategy).toBeUndefined();
    });

    it("never launches a T3 run from ordinary comments, agent comments, X-Bitig-Agent headers, or MCP add_comment", async () => {
      await connectT3Host();
      const project = await createProjectAndMap();
      const task = await createTask(project.id, { title: "No unauthorized launches" });

      // 1. Ordinary human comment without /t3 run
      expect(
        (
          await request(`/api/tasks/${task.id}/comments`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ body: "Can someone run /t3 run on this?", author: "emre" }),
          })
        ).status,
      ).toBe(201);

      // 2. authorType: "agent" comment with /t3 run
      expect(
        (
          await request(`/api/tasks/${task.id}/comments`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ body: "/t3 run", authorType: "agent", author: "claude" }),
          })
        ).status,
      ).toBe(201);

      // 3. Request carrying X-Bitig-Agent header
      expect(
        (
          await request(`/api/tasks/${task.id}/comments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Bitig-Agent": "claude-code",
            },
            body: JSON.stringify({ body: "/t3 run", authorType: "human", author: "emre" }),
          })
        ).status,
      ).toBe(201);

      // 4. MCP add_comment tool call with /t3 run
      const mcpRes = await app.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: TEST_MCP_AUTH_HEADER,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "add_comment",
              arguments: { taskId: task.id, body: "/t3 run model=claude-opus-4-7 worktree" },
            },
          }),
        },
        env,
      );
      expect(mcpRes.status).toBe(200);

      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);
      expect(await new T3D1Store(env.DB).getAgentRunByTaskId(task.id)).toBeUndefined();
      const unchangedTask = await (await request(`/api/tasks/${task.id}`)).json<Task>();
      expect(unchangedTask.status).toBe("todo");
    });

    it("enforces pendingApproval, dependsOn, project mapping, active host connection, and no-active-run gates for /t3 run comments", async () => {
      await connectT3Host();
      const project = await createProjectAndMap();
      const unmappedProject = await (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Unmapped", key: "UNM" }),
        })
      ).json<Project>();

      const depTask = await createTask(project.id, { title: "Blocker" });
      const pendingTask = await createTask(project.id, { title: "Needs approval", pendingApproval: true });
      const blockedTask = await createTask(project.id, { title: "Blocked", dependsOn: [depTask.id] });
      const unmappedTask = await createTask(unmappedProject.id, { title: "Unmapped task" });

      async function postRunCommand(taskId: string, cmd = "/t3 run"): Promise<void> {
        const res = await request(`/api/tasks/${taskId}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: cmd, author: "emre" }),
        });
        expect(res.status).toBe(201);
      }

      // 1. pendingApproval: true blocks launch
      await postRunCommand(pendingTask.id);
      // 2. unfinished dependsOn blocks launch
      await postRunCommand(blockedTask.id);
      // 3. unmapped project blocks launch
      await postRunCommand(unmappedTask.id);

      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);
      const store = new T3D1Store(env.DB);
      expect(await store.getAgentRunByTaskId(pendingTask.id)).toBeUndefined();
      expect(await store.getAgentRunByTaskId(blockedTask.id)).toBeUndefined();
      expect(await store.getAgentRunByTaskId(unmappedTask.id)).toBeUndefined();

      // 4. Disconnected or unreachable host connection blocks launch (does not queue or mutate task status)
      mockState.failMcpConnection = true;
      await postRunCommand(depTask.id);
      expect(await store.getAgentRunByTaskId(depTask.id)).toBeUndefined();
      expect((await (await request(`/api/tasks/${depTask.id}`)).json<Task>()).status).toBe("todo");

      mockState.failMcpConnection = false;
      await request("/api/t3/connection", { method: "DELETE" });
      await postRunCommand(depTask.id);
      expect(await store.getAgentRunByTaskId(depTask.id)).toBeUndefined();

      // Reconnect and launch depTask via /t3 run
      await connectT3Host();
      await postRunCommand(depTask.id, "/t3 run root");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);
      expect((await store.getAgentRunByTaskId(depTask.id))?.state).toBe("working");

      // 5. Task with an already active run ignores a second /t3 run command and does not forward it as a message
      await postRunCommand(depTask.id, "/t3 run worktree");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(0);
    });
  });

  describe("multi-host T3 persistence, host-bound mappings, and originating-host routing (#BIT-147)", () => {
    const HOST_A_ORIGIN = "https://t3-host-a.example.test";
    const HOST_A_MCP_URL = `${HOST_A_ORIGIN}/mcp`;
    const HOST_B_ORIGIN = "https://t3-host-b.example.test";
    const HOST_B_MCP_URL = `${HOST_B_ORIGIN}/mcp`;

    let hostAState: MockT3ServerState;
    let hostBState: MockT3ServerState;
    let multiApp: ReturnType<typeof createApp>;

    function createBaseState(overrides: Partial<MockT3ServerState>): MockT3ServerState {
      return {
        expiresInSeconds: 30 * 24 * 60 * 60,
        failMcpConnection: false,
        threadStatus: "running",
        pendingRequestCount: 0,
        pendingRequestIds: [],
        pendingQuestions: [],
        recentRunStatus: "running",
        activeRunId: null,
        threadModelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
        threadList: [],
        toolCalls: [],
        ...overrides,
      };
    }

    beforeEach(() => {
      hostAState = createBaseState({
        origin: HOST_A_ORIGIN,
        accessToken: "token-host-a-v1",
        clientId: "client-host-a",
        remoteProjects: [{ id: "t3-proj-a", title: "Alpha", workspaceRoot: "~/www/Alpha" }],
      });
      hostBState = createBaseState({
        origin: HOST_B_ORIGIN,
        accessToken: "token-host-b-v1",
        clientId: "client-host-b",
        remoteProjects: [{ id: "t3-proj-b", title: "Beta", workspaceRoot: "/var/www/Beta" }],
      });
      const fetchA = createMockT3Fetch(hostAState);
      const fetchB = createMockT3Fetch(hostBState);
      const multiFetch: typeof fetch = (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        const url = new URL(req.url);
        if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
        if (url.origin === HOST_B_ORIGIN) return fetchB(input, init);
        return Promise.resolve(new Response("Unknown T3 host origin", { status: 404 }));
      };
      multiApp = createApp({ t3Fetch: multiFetch });
    });

    function multiRequest(path: string, init?: RequestInit): Promise<Response> {
      const headers = new Headers(init?.headers);
      if (!headers.has("Authorization")) {
        headers.set("Authorization", TEST_AUTH_HEADER);
      }
      if (!headers.has("cf-connecting-ip")) {
        headers.set("cf-connecting-ip", testClientIp);
      }
      return Promise.resolve(multiApp.request(`${BASE_URL}${path}`, { ...init, headers }, env));
    }

    async function authorizeHost(input: {
      mcpUrl: string;
      hostId?: string;
      label?: string;
      kind?: "user" | "container";
      projectsRoot?: string;
    }): Promise<string | null> {
      const startRes = await multiRequest("/api/t3/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      expect(startRes.status).toBe(200);
      const { state } = await startRes.json<{ authorizationUrl: string; state: string }>();
      const callbackRes = await multiApp.request(
        `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
        { method: "GET" },
        env,
      );
      expect(callbackRes.status).toBe(302);
      return callbackRes.headers.get("location");
    }

    it("tells an initial host connection apart from a reauthorisation, and reports the host kind", async () => {
      const initialLocation = await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
      expect(initialLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=user`);

      const hostsRes = await multiRequest("/api/t3/hosts");
      const { hosts } = await hostsRes.json<{ hosts: T3HostConnectionStatus[] }>();
      const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
      if (!hostA) {
        throw new Error("Expected Host A to be connected");
      }

      const reauthLocation = await authorizeHost({ mcpUrl: HOST_A_MCP_URL, hostId: hostA.id, kind: "user" });
      expect(reauthLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=reauth&t3_kind=user`);

      const containerLocation = await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Sandbox", kind: "container" });
      expect(containerLocation).toBe(`${BASE_URL}/settings?t3=connected&t3_action=new&t3_kind=container`);
    });

    it("maintains two independently authenticated hosts, scopes OAuth reauthorisation and capability caches per host, and supports host CRUD", async () => {
      await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
      await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Sandbox", kind: "container" });

      const hostsRes = await multiRequest("/api/t3/hosts");
      expect(hostsRes.status).toBe(200);
      const { hosts } = await hostsRes.json<{ hosts: T3HostConnectionStatus[] }>();
      expect(hosts).toHaveLength(2);
      const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
      const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
      if (!hostA || !hostB) {
        throw new Error("Expected both Host A and Host B to be connected");
      }
      expect(hostA).toMatchObject({
        id: "default",
        connected: true,
        label: "Workstation",
        kind: "user",
        projectsRoot: "~/www",
        mcpUrl: HOST_A_MCP_URL,
      });
      expect(hostB).toMatchObject({
        connected: true,
        label: "Sandbox",
        kind: "container",
        projectsRoot: "/var/www",
        mcpUrl: HOST_B_MCP_URL,
      });
      expect(hostB.id).not.toBe("default");

      // Per-host connection status and GET /api/t3/hosts/:hostId
      const statusARes = await multiRequest(`/api/t3/connection?hostId=${hostA.id}`);
      expect(await statusARes.json<T3ConnectionStatus>()).toMatchObject({
        connected: true,
        id: hostA.id,
        label: "Workstation",
        kind: "user",
        projectsRoot: "~/www",
        mcpUrl: HOST_A_MCP_URL,
      });
      const hostBDetailRes = await multiRequest(`/api/t3/hosts/${hostB.id}`);
      expect(await hostBDetailRes.json<T3HostConnectionStatus>()).toMatchObject({
        id: hostB.id,
        label: "Sandbox",
        kind: "container",
        projectsRoot: "/var/www",
      });

      // PATCH /api/t3/hosts/:hostId updates label/projectsRoot on Host B only
      const patchRes = await multiRequest(`/api/t3/hosts/${hostB.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Cloud Sandbox", projectsRoot: "/srv/workspaces/" }),
      });
      expect(patchRes.status).toBe(200);
      expect(await patchRes.json<T3HostConnectionStatus>()).toMatchObject({
        id: hostB.id,
        label: "Cloud Sandbox",
        kind: "container",
        projectsRoot: "/srv/workspaces",
      });

      // Per-host project listing
      const projARes = await multiRequest(`/api/t3/projects?hostId=${hostA.id}`);
      expect((await projARes.json<{ projects: T3RemoteProject[] }>()).projects).toEqual([
        { id: "t3-proj-a", title: "Alpha", workspaceRoot: "~/www/Alpha" },
      ]);
      const projBRes = await multiRequest(`/api/t3/projects?hostId=${hostB.id}`);
      expect((await projBRes.json<{ projects: T3RemoteProject[] }>()).projects).toEqual([
        { id: "t3-proj-b", title: "Beta", workspaceRoot: "/var/www/Beta" },
      ]);

      // Per-host capability caching: Host A and Host B do not share cache entries
      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
      expect(hostAState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);
      expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(0);

      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
      expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);

      // Reauthorising Host A rotates Host A's token & invalidates Host A's capability cache without touching Host B
      hostAState.accessToken = "token-host-a-v2";
      await authorizeHost({ mcpUrl: HOST_A_MCP_URL, hostId: hostA.id });

      // Host B still works with token-host-b-v1 and its capability cache remains warm
      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostB.id}`)).status).toBe(200);
      expect(hostBState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(1);

      // Host A's updatedAt changed on reauthorisation, so its capability cache refreshes with token-host-a-v2
      expect((await multiRequest(`/api/t3/capabilities?hostId=${hostA.id}`)).status).toBe(200);
      expect(hostAState.toolCalls.filter((c) => c.name === "orchestrator_capabilities")).toHaveLength(2);
    });

    it("isolates identical project thread IDs, explicit disconnection, and unavailable hosts", async () => {
      await authorizeHost({ mcpUrl: HOST_A_MCP_URL });
      await authorizeHost({ mcpUrl: HOST_B_MCP_URL });
      const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
      const hosts = await store.listConnections();
      const hostA = hosts.find((host) => host.mcpUrl === HOST_A_MCP_URL);
      const hostB = hosts.find((host) => host.mcpUrl === HOST_B_MCP_URL);
      if (!hostA || !hostB) throw new Error("Expected both hosts");
      const project = await (await multiRequest("/api/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Host collisions", key: "COL" }),
      })).json<Project>();
      const now = Date.now();
      const threadId = "same-remote-id";
      for (const host of [hostA, hostB]) {
        await store.saveProjectThread({
          id: defaultIdGenerator(), projectId: project.id, hostId: host.id,
          t3ProjectId: "same-project-id", threadId, title: host.id, state: "finished",
          workspaceStrategy: "worktree", startedAt: now, updatedAt: now,
        });
      }
      const path = `/api/t3/projects/${project.id}/threads/${threadId}`;
      expect((await multiRequest(`${path}/messages`)).status).toBe(400);
      expect((await multiRequest(`${path}/settle`, { method: "POST" })).status).toBe(400);
      expect(hostAState.toolCalls).toHaveLength(0);
      expect(hostBState.toolCalls).toHaveLength(0);
      hostAState.threadStatus = "idle";
      hostAState.recentRunStatus = "completed";
      const read = await multiRequest(`${path}/messages?hostId=${hostA.id}`);
      expect(read.status).toBe(200);
      expect((await read.json<ProjectT3ThreadMessagesResponse>()).thread.hostId).toBe(hostA.id);
      expect(hostBState.toolCalls).toHaveLength(0);
      expect((await multiRequest(`${path}/settle?hostId=${hostA.id}`, { method: "POST" })).status).toBe(204);
      expect(await store.getProjectThread(project.id, threadId, hostA.id)).toBeUndefined();
      expect(await store.getProjectThread(project.id, threadId, hostB.id)).toBeDefined();

      expect((await multiRequest("/api/t3/connection", { method: "DELETE" })).status).toBe(400);
      expect(await store.listConnections()).toHaveLength(2);
      expect((await multiRequest(`/api/t3/connection?hostId=${hostA.id}`, { method: "DELETE" })).status).toBe(204);
      expect(await store.getConnection(hostB.id)).toBeDefined();
      hostBState.failMcpConnection = true;
      const offline = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
      expect(offline.status).toBe(502);
      expect(await offline.text()).toContain(hostB.id);
      hostBState.failMcpConnection = false;
      await env.DB.prepare("UPDATE t3_connections SET expires_at = ? WHERE id = ?").bind(now - 1, hostB.id).run();
      const expired = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
      expect(expired.status).toBe(400);
      expect(await expired.text()).toContain(hostB.id);
      expect((await multiRequest(`/api/t3/connection?hostId=${hostB.id}`, { method: "DELETE" })).status).toBe(204);
      const disconnected = await multiRequest(`${path}/messages?hostId=${hostB.id}`);
      expect(disconnected.status).toBe(400);
      expect(await disconnected.text()).toContain(hostB.id);
      expect(await store.getProjectThread(project.id, threadId, hostB.id)).toBeDefined();
    });

    it("keeps at most one active host mapping per project and preserves the originating host on historical runs and project threads after reattaching", async () => {
      await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
      await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
      const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
      const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
      const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
      if (!hostA || !hostB) {
        throw new Error("Expected both Host A and Host B to be connected");
      }

      const project = await (
        await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Bitig", key: "BIT" }),
        })
      ).json<Project>();

      // Map project to Host A
      const mapARes = await multiRequest(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostId: hostA.id,
          t3ProjectId: "t3-proj-a",
          t3ProjectTitle: "Alpha",
        }),
      });
      expect(mapARes.status).toBe(200);
      expect(await mapARes.json<T3ProjectMapping>()).toMatchObject({
        projectId: project.id,
        hostId: hostA.id,
        t3ProjectId: "t3-proj-a",
      });

      // Launch Task 1 run and Project Thread 1 while mapped to Host A
      const task1 = await (
        await multiRequest("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title: "Task on Host A" }),
        })
      ).json<Task>();
      hostAState.launchThreadId = "thread-on-host-a";
      const run1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(run1Res.status).toBe(201);
      expect((await run1Res.json<{ run: AgentRun }>()).run).toMatchObject({
        taskId: task1.id,
        hostId: hostA.id,
        threadId: "thread-on-host-a",
      });

      hostAState.launchThreadId = "proj-thread-on-host-a";
      const pt1Res = await multiRequest(`/api/t3/projects/${project.id}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Inspect Host A", workspaceStrategy: "worktree" }),
      });
      expect(pt1Res.status).toBe(201);
      const pt1 = await pt1Res.json<ProjectT3Thread>();
      expect(pt1).toMatchObject({
        projectId: project.id,
        hostId: hostA.id,
        threadId: "proj-thread-on-host-a",
      });

      // Active sessions must prevent host removal and project reattachment (#BIT-149).
      expect((await multiRequest(`/api/t3/hosts/${hostA.id}`, { method: "DELETE" })).status).toBe(409);
      expect((await multiRequest(`/api/t3/mappings/${project.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-b", t3ProjectTitle: "Beta" }),
      })).status).toBe(409);
      const runStore = new T3D1Store(env.DB);
      await runStore.updateAgentRunState(task1.id, { state: "finished" });
      await runStore.updateProjectThreadState(project.id, pt1.threadId, { state: "finished", hostId: hostA.id });

      // Reattach after sessions finish: historical operations retain Host A.
      const mapBRes = await multiRequest(`/api/t3/mappings/${project.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostId: hostB.id,
          t3ProjectId: "t3-proj-b",
          t3ProjectTitle: "Beta",
        }),
      });
      expect(mapBRes.status).toBe(200);
      const { mappings } = await (await multiRequest("/api/t3/mappings")).json<{ mappings: T3ProjectMapping[] }>();
      expect(mappings).toHaveLength(1);
      expect(mappings[0]).toMatchObject({
        projectId: project.id,
        hostId: hostB.id,
        t3ProjectId: "t3-proj-b",
      });

      // Clear tool call logs to verify subsequent operations on historical runs/threads still target Host A
      hostAState.toolCalls.length = 0;
      hostBState.toolCalls.length = 0;

      // 1. Live status & reply on Task 1 route to Host A (never Host B)
      hostAState.threadStatus = "idle";
      hostAState.recentRunStatus = "completed";
      const live1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`);
      expect(live1Res.status).toBe(200);
      expect((await live1Res.json<T3TaskRunLiveResponse>()).run?.hostId).toBe(hostA.id);
      expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_read")).toBe(true);
      expect(hostBState.toolCalls).toHaveLength(0);

      const reply1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Follow up on Host A", author: "emre" }),
      });
      expect(reply1Res.status).toBe(201);
      expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
      expect(hostBState.toolCalls).toHaveLength(0);

      // 2. Reading & messaging Project Thread 1 route to Host A (never Host B)
      hostAState.toolCalls.length = 0;
      const msg1Res = await multiRequest(
        `/api/t3/projects/${project.id}/threads/${pt1.threadId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: "Message on Host A thread" }),
        },
      );
      expect(msg1Res.status).toBe(201);
      expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
      expect(hostBState.toolCalls).toHaveLength(0);

      // 3. New task run on the reattached project launches on Host B!
      const task2 = await (
        await multiRequest("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title: "Task on Host B" }),
        })
      ).json<Task>();
      hostBState.launchThreadId = "thread-on-host-b";
      const run2Res = await multiRequest(`/api/tasks/${task2.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(run2Res.status).toBe(201);
      expect((await run2Res.json<{ run: AgentRun }>()).run).toMatchObject({
        taskId: task2.id,
        hostId: hostB.id,
        t3ProjectId: "t3-proj-b",
        threadId: "thread-on-host-b",
      });
      expect(hostBState.toolCalls.some((c) => c.name === "t3_thread_launch")).toBe(true);

      // Stop Task 1 and settle Project Thread 1 on Host A, then verify Host A can be deleted
      expect((await multiRequest(`/api/tasks/${task1.id}/t3-run/stop`, { method: "POST" })).status).toBe(200);
      expect(
        (
          await multiRequest(`/api/t3/projects/${project.id}/threads/${pt1.threadId}/settle`, {
            method: "POST",
          })
        ).status,
      ).toBe(204);
      expect((await multiRequest(`/api/t3/hosts/${hostA.id}`, { method: "DELETE" })).status).toBe(204);
    });

    it("isolates identical threadId and t3ProjectId across different hosts and enforces tenant separation across organisations", async () => {
      // Both hosts advertise the exact same t3ProjectId and launch the exact same threadId
      hostAState.remoteProjects = [{ id: "t3-proj-shared", title: "SharedA", workspaceRoot: "~/www/SharedA" }];
      hostBState.remoteProjects = [{ id: "t3-proj-shared", title: "SharedB", workspaceRoot: "/var/www/SharedB" }];
      hostAState.launchThreadId = "thread-collision-1";
      hostBState.launchThreadId = "thread-collision-1";

      await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
      await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
      const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
      const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
      const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
      if (!hostA || !hostB) {
        throw new Error("Expected both Host A and Host B to be connected");
      }

      const proj1 = await (
        await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Proj 1", key: "PR1" }),
        })
      ).json<Project>();
      const proj2 = await (
        await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Proj 2", key: "PR2" }),
        })
      ).json<Project>();

      await multiRequest(`/api/t3/mappings/${proj1.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-shared", t3ProjectTitle: "SharedA" }),
      });
      await multiRequest(`/api/t3/mappings/${proj2.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-shared", t3ProjectTitle: "SharedB" }),
      });

      // Launch root-checkout project threads on both projects; neither collides on root busy check or DB index
      const pt1Res = await multiRequest(`/api/t3/projects/${proj1.id}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Root on Host A", workspaceStrategy: "root" }),
      });
      expect(pt1Res.status).toBe(201);

      const pt2Res = await multiRequest(`/api/t3/projects/${proj2.id}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Root on Host B", workspaceStrategy: "root" }),
      });
      expect(pt2Res.status).toBe(201);

      // Reconcile via GET /api/t3/runs when Host A's thread is running and Host B's thread is finished
      hostAState.threadList = [{ id: "thread-collision-1", status: "running", pendingRequestCount: 0 }];
      hostBState.threadList = [{ id: "thread-collision-1", status: "idle", pendingRequestCount: 0 }];
      const runsRes = await multiRequest("/api/t3/runs");
      expect(runsRes.status).toBe(200);
      const runsBody = await runsRes.json<T3RunsLiveResponse>();
      expect(runsBody.activeSessions?.find((s) => s.projectId === proj1.id)).toMatchObject({
        projectId: proj1.id,
        hostId: hostA.id,
        threadId: "thread-collision-1",
        state: "working",
      });
      expect(runsBody.activeSessions?.find((s) => s.projectId === proj2.id)).toBeUndefined();

      // Tenant separation: another organisation cannot see or mutate Host A or Host B
      const otherOrgStore = new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000099");
      expect(await otherOrgStore.listConnections()).toEqual([]);
      expect(await otherOrgStore.getConnection(hostA.id)).toBeUndefined();
      expect(await otherOrgStore.updateConnection(hostA.id, { label: "Hijacked" })).toBeUndefined();
      expect(await otherOrgStore.deleteConnection(hostA.id)).toBe(false);
      expect((await otherOrgStore.getConnection(hostA.id)) ?? (await new T3D1Store(env.DB).getConnection(hostA.id))).toBeDefined();
    });

    describe("host-bound project creation, detach, reattach, and deletion (#BIT-151)", () => {
      async function multiMcpCall(
        name: string,
        args: Record<string, unknown>,
        headers?: Record<string, string>,
      ): Promise<{ isError?: boolean; text: string }> {
        const res = await multiRequest("/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...headers,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        expect(res.status).toBe(200);
        const raw = await res.text();
        const jsonLine =
          raw
            .split("\n")
            .find((l) => l.startsWith("data: "))
            ?.slice("data: ".length) ?? raw;
        const parsed = JSON.parse(jsonLine) as {
          result?: { isError?: boolean; content?: { type: string; text: string }[] };
          error?: { message?: string };
        };
        if (parsed.error) {
          return { isError: true, text: parsed.error.message ?? JSON.stringify(parsed.error) };
        }
        return {
          ...(parsed.result?.isError !== undefined ? { isError: parsed.result.isError } : {}),
          text: parsed.result?.content?.[0]?.text ?? "",
        };
      }

      async function createOrgMemberToken(role: OrganisationRole, platformAdmin = false): Promise<string> {
        const suffix = defaultIdGenerator().replaceAll("-", "").slice(-12);
        const user = await new D1UserStore(env.DB).create({
          email: `${role}-${defaultIdGenerator()}@bitig.test`,
          username: `${role}${suffix}`,
          displayName: `Org ${role}`,
        });
        if (platformAdmin) {
          await new D1UserStore(env.DB).update(user.id, { platformRole: "admin" });
        }
        await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
        const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
        await new D1AccessTokenStore(env.DB).create({
          userId: user.id,
          orgId: DEFAULT_ORGANISATION_ID,
          name: `${role} token`,
          tokenHash: await sha256Hex(rawToken),
          prefix: rawToken.slice(0, 8),
        });
        return `Bearer ${rawToken}`;
      }

      async function createOutsiderOwnerToken(): Promise<string> {
        const suffix = defaultIdGenerator().replaceAll("-", "").slice(-12);
        const outsider = await new D1UserStore(env.DB).create({
          email: `outsider-${defaultIdGenerator()}@bitig.test`,
          username: `outsider${suffix}`,
          displayName: "Outsider Owner",
        });
        const otherOrg = await new D1OrganisationStore(env.DB).create(
          {
            name: "Outsider Org",
            slug: `outsider-${suffix}`,
          },
          outsider.id,
        );
        const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
        await new D1AccessTokenStore(env.DB).create({
          userId: outsider.id,
          orgId: otherOrg.id,
          name: "outsider owner token",
          tokenHash: await sha256Hex(rawToken),
          prefix: rawToken.slice(0, 8),
        });
        return `Bearer ${rawToken}`;
      }

      it("creates a project from a folder on a selected host, keeps existing T3 mappings intact, detaches (refused while sessions run), reattaches to another host, and deletes without touching host files", async () => {
        hostAState.remoteProjects = [{ id: "t3-legacy-existing", title: "Legacy", workspaceRoot: "~/www/legacy" }];
        hostBState.remoteProjects = [];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Workstation", kind: "user" });
        await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Container Host", kind: "container" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
        const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
        if (!hostA || !hostB) {
          throw new Error("Expected both Host A and Host B to be connected");
        }

        // Seed an existing legacy mapping without workspaceRoot to verify backward compatibility
        const legacyProject = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Legacy Mapped", key: "LEG" }),
          })
        ).json<Project>();
        await new T3D1Store(env.DB).upsertProjectMapping({
          projectId: legacyProject.id,
          hostId: hostA.id,
          t3ProjectId: "t3-legacy-existing",
          t3ProjectTitle: "Legacy",
        });

        // 1. Create a host-bound project on Host A from ~/www/website-redesign/ via POST /api/projects
        const createRes = await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Website Redesign",
            key: "WEB",
            hostId: hostA.id,
            workspaceRoot: "~/www/website-redesign/",
          }),
        });
        expect(createRes.status).toBe(201);
        const created = await createRes.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
        expect(created.created).toBe(true);
        expect(created.mapping).toMatchObject({
          projectId: created.id,
          hostId: hostA.id,
          t3ProjectId: "t3-proj-2",
          t3ProjectTitle: "Website Redesign",
          workspaceRoot: "~/www/website-redesign",
        });
        expect(hostAState.toolCalls.find((c) => c.name === "t3_project_create")?.arguments).toEqual({
          title: "Website Redesign",
          workspaceRoot: "~/www/website-redesign",
        });
        expect(hostBState.toolCalls.filter((c) => c.name === "t3_project_create")).toHaveLength(0);

        // Existing legacy mapping remains untouched alongside the new host-bound mapping
        const { mappings: afterCreateMappings } = await (
          await multiRequest("/api/t3/mappings")
        ).json<{ mappings: T3ProjectMapping[] }>();
        expect(afterCreateMappings.find((m) => m.projectId === legacyProject.id)).toMatchObject({
          projectId: legacyProject.id,
          hostId: hostA.id,
          t3ProjectId: "t3-legacy-existing",
          t3ProjectTitle: "Legacy",
        });
        expect(afterCreateMappings.find((m) => m.projectId === legacyProject.id)?.workspaceRoot).toBeUndefined();
        expect(afterCreateMappings.find((m) => m.projectId === created.id)?.workspaceRoot).toBe(
          "~/www/website-redesign",
        );

        // 2. Start a running session on the project; detaching must be refused on both REST routes and MCP
        const task = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: created.id, title: "Active session" }),
          })
        ).json<Task>();
        hostAState.launchThreadId = "thread-active-web";
        expect(
          (
            await multiRequest(`/api/tasks/${task.id}/t3-run`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ workspaceStrategy: "worktree" }),
            })
          ).status,
        ).toBe(201);

        const detachBusyRest1 = await multiRequest(`/api/t3/projects/${created.id}/host-folder`, {
          method: "DELETE",
        });
        expect(detachBusyRest1.status).toBe(409);
        expect((await detachBusyRest1.json<{ error: string }>()).error).toBe("project_busy");

        const detachBusyRest2 = await multiRequest(`/api/projects/${created.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceRoot: null }),
        });
        expect(detachBusyRest2.status).toBe(409);
        expect((await detachBusyRest2.json<{ error: string }>()).error).toBe("project_busy");

        const detachBusyMcp = await multiMcpCall("update_project", {
          id: created.id,
          workspaceRoot: null,
        });
        expect(detachBusyMcp.isError).toBe(true);
        expect(detachBusyMcp.text).toContain("[project_busy]");
        expect(hostAState.toolCalls.some((c) => c.name === "t3_project_delete")).toBe(false);

        // Deleting the project while a session is active is also refused
        expect((await multiRequest(`/api/projects/${created.id}`, { method: "DELETE" })).status).toBe(409);

        // 3. Finish the session, then detach from Host A: removes T3 registration and mapping, leaves files untouched
        await new T3D1Store(env.DB).updateAgentRunState(task.id, { state: "finished" });
        hostAState.toolCalls.length = 0;

        const detachRes = await multiRequest(`/api/projects/${created.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceRoot: null }),
        });
        expect(detachRes.status).toBe(200);
        expect(await detachRes.json()).toMatchObject({
          id: created.id,
          mapping: null,
          unregistered: true,
        });
        expect(hostAState.toolCalls.map((c) => c.name)).toEqual(["t3_project_list", "t3_project_delete"]);
        expect(hostAState.toolCalls[1]?.arguments).toEqual({ projectId: "t3-proj-2" });
        expect(await new T3D1Store(env.DB).getProjectMapping(created.id)).toBeUndefined();

        // 4. Reattach the project to Host B by choosing an existing folder on Host B
        const reattachRes = await multiRequest(`/api/projects/${created.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            hostId: hostB.id,
            workspaceRoot: "/var/www/website-redesign/",
          }),
        });
        expect(reattachRes.status).toBe(200);
        const reattached = await reattachRes.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
        expect(reattached.created).toBe(true);
        expect(reattached.mapping).toMatchObject({
          projectId: created.id,
          hostId: hostB.id,
          t3ProjectId: "t3-proj-1",
          t3ProjectTitle: "Website Redesign",
          workspaceRoot: "/var/www/website-redesign",
        });
        expect(hostBState.toolCalls.find((c) => c.name === "t3_project_create")?.arguments).toEqual({
          title: "Website Redesign",
          workspaceRoot: "/var/www/website-redesign",
        });

        // Also test MCP create_project, detach, and reattach across hosts
        const mcpCreate = await multiMcpCall("create_project", {
          name: "MCP Service",
          key: "MCP",
          hostId: hostA.id,
          workspaceRoot: "~/www/mcp-service/",
        });
        expect(mcpCreate.isError).toBeFalsy();
        const mcpProj = JSON.parse(mcpCreate.text) as Project & {
          mapping: T3ProjectMapping;
          created: boolean;
        };
        expect(mcpProj.created).toBe(true);
        expect(mcpProj.mapping).toMatchObject({
          projectId: mcpProj.id,
          hostId: hostA.id,
          workspaceRoot: "~/www/mcp-service",
        });

        const mcpDetach = await multiMcpCall("update_project", {
          id: mcpProj.id,
          workspaceRoot: null,
        });
        expect(mcpDetach.isError).toBeFalsy();
        expect(JSON.parse(mcpDetach.text)).toMatchObject({
          id: mcpProj.id,
          mapping: null,
          unregistered: true,
        });

        const mcpReattach = await multiMcpCall("update_project", {
          id: mcpProj.id,
          hostId: hostB.id,
          workspaceRoot: "/var/www/mcp-service",
        });
        expect(mcpReattach.isError).toBeFalsy();
        expect(JSON.parse(mcpReattach.text)).toMatchObject({
          id: mcpProj.id,
          created: true,
          mapping: {
            projectId: mcpProj.id,
            hostId: hostB.id,
            workspaceRoot: "/var/www/mcp-service",
          },
        });

        // 5. Delete project via REST and MCP: never touches host files or calls destructive host tools
        hostAState.toolCalls.length = 0;
        hostBState.toolCalls.length = 0;
        const delRest = await multiRequest(`/api/projects/${created.id}`, { method: "DELETE" });
        expect(delRest.status).toBe(204);
        expect(hostAState.toolCalls).toHaveLength(0);
        expect(hostBState.toolCalls).toHaveLength(0);
        expect(await new T3D1Store(env.DB).getProjectMapping(created.id)).toBeUndefined();

        const delMcp = await multiMcpCall("delete_project", { id: mcpProj.id });
        expect(delMcp.isError).toBeFalsy();
        expect(hostAState.toolCalls).toHaveLength(0);
        expect(hostBState.toolCalls).toHaveLength(0);
        expect(await new T3D1Store(env.DB).getProjectMapping(mcpProj.id)).toBeUndefined();

        // Legacy mapping is still untouched after all operations
        expect(await new T3D1Store(env.DB).getProjectMapping(legacyProject.id)).toMatchObject({
          projectId: legacyProject.id,
          hostId: hostA.id,
          t3ProjectId: "t3-legacy-existing",
        });
      });

      it("covers invalid paths, missing folder with rollback, already-registered folder, retries, and offline host on REST and MCP", async () => {
        hostAState.remoteProjects = [];
        hostBState.remoteProjects = [];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) {
          throw new Error("Expected Host A to be connected");
        }

        // 1. Invalid paths are rejected before calling T3 and create no project
        for (const badPath of ["../escape", "relative/path", "--upload-pack=x", "/", "~", "~/.."]) {
          const res = await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Invalid Path",
              key: "INV",
              hostId: hostA.id,
              workspaceRoot: badPath,
            }),
          });
          expect(res.status).toBe(400);
          const mcpRes = await multiMcpCall("create_project", {
            name: "Invalid Path",
            key: "INV",
            hostId: hostA.id,
            workspaceRoot: badPath,
          });
          expect(mcpRes.isError).toBe(true);
        }
        expect(hostAState.toolCalls).toHaveLength(0);
        expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

        // 2. Missing folder returns actionable error and rolls back the Bitig project so key can be reused
        hostAState.toolErrors = {
          t3_project_create: JSON.stringify({
            _tag: "OrchestratorMcpFailure",
            code: "invalid_request",
            message: "Workspace root ~/www/missing does not exist.",
          }),
        };
        const missingRest = await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Retryable",
            key: "RTY",
            hostId: hostA.id,
            workspaceRoot: "~/www/missing",
          }),
        });
        expect(missingRest.status).toBe(422);
        const missingBody = await missingRest.json<{ error: string; message: string }>();
        expect(missingBody.error).toBe("t3_rejected");
        expect(missingBody.message).toContain("does not exist");
        expect(missingBody.message).toContain("Check that the folder exists on the host");
        expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

        const missingMcp = await multiMcpCall("create_project", {
          name: "Retryable",
          key: "RTY",
          hostId: hostA.id,
          workspaceRoot: "~/www/missing",
        });
        expect(missingMcp.isError).toBe(true);
        expect(missingMcp.text).toContain("[t3_rejected]");
        expect(missingMcp.text).toContain("does not exist");
        expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

        // 3. Offline host returns actionable 503 host_offline error and rolls back the Bitig project
        hostAState.toolErrors = {};
        hostAState.failMcpConnection = true;
        const offlineRest = await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Retryable",
            key: "RTY",
            hostId: hostA.id,
            workspaceRoot: "~/www/retryable",
          }),
        });
        expect(offlineRest.status).toBe(503);
        const offlineBody = await offlineRest.json<{ error: string; message: string }>();
        expect(offlineBody.error).toBe("host_offline");
        expect(offlineBody.message).toContain("Check that T3 is running");
        expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

        const offlineMcp = await multiMcpCall("create_project", {
          name: "Retryable",
          key: "RTY",
          hostId: hostA.id,
          workspaceRoot: "~/www/retryable",
        });
        expect(offlineMcp.isError).toBe(true);
        expect(offlineMcp.text).toContain("[host_offline]");
        expect(await (await multiRequest("/api/projects")).json<Project[]>()).toEqual([]);

        // 4. Retry when host comes back online and folder was already registered in T3 links it without duplicate registration
        hostAState.failMcpConnection = false;
        hostAState.remoteProjects = [{ id: "t3-preexisting", title: "retryable", workspaceRoot: "~/www/retryable" }];
        hostAState.toolCalls.length = 0;

        const retryRest = await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Retryable",
            key: "RTY",
            hostId: hostA.id,
            workspaceRoot: "~/www/retryable",
          }),
        });
        expect(retryRest.status).toBe(201);
        const recovered = await retryRest.json<Project & { mapping: T3ProjectMapping; created: boolean }>();
        expect(recovered.created).toBe(false);
        expect(recovered.mapping).toMatchObject({
          projectId: recovered.id,
          hostId: hostA.id,
          t3ProjectId: "t3-preexisting",
          workspaceRoot: "~/www/retryable",
        });
        expect(hostAState.toolCalls.some((c) => c.name === "t3_project_create")).toBe(false);

        // 5. Creating another project pointing to a folder already linked to Retryable fails with 409 folder_mapped_to_other_project and rolls back
        const conflictRest = await multiRequest("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Duplicate Folder",
            key: "DUP",
            hostId: hostA.id,
            workspaceRoot: "~/www/retryable",
          }),
        });
        expect(conflictRest.status).toBe(409);
        expect((await conflictRest.json<{ error: string }>()).error).toBe("folder_mapped_to_other_project");
        const allProjects = await (await multiRequest("/api/projects")).json<Project[]>();
        expect(allProjects.map((p) => p.key)).toEqual(["RTY"]);
      });

      it("refuses members (viewer, editor, platform admin) and non-members on REST and MCP", async () => {
        hostAState.remoteProjects = [];
        hostBState.remoteProjects = [];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
        const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
        if (!hostA || !hostB) {
          throw new Error("Expected both Host A and Host B to be connected");
        }

        const project = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Owner Bound",
              key: "OWN",
              hostId: hostA.id,
              workspaceRoot: "~/www/owner-bound",
            }),
          })
        ).json<Project & { mapping: T3ProjectMapping }>();

        const viewerAuth = await createOrgMemberToken("viewer", false);
        const editorAuth = await createOrgMemberToken("editor", false);
        const adminEditorAuth = await createOrgMemberToken("editor", true);
        const outsiderAuth = await createOutsiderOwnerToken();

        hostAState.toolCalls.length = 0;
        hostBState.toolCalls.length = 0;

        for (const Authorization of [viewerAuth, editorAuth, adminEditorAuth]) {
          // Create project from folder (REST + MCP)
          expect(
            (
              await multiRequest("/api/projects", {
                method: "POST",
                headers: { Authorization, "Content-Type": "application/json" },
                body: JSON.stringify({
                  name: "Forbidden",
                  key: "FRB",
                  hostId: hostA.id,
                  workspaceRoot: "~/www/forbidden",
                }),
              })
            ).status,
          ).toBe(403);
          const mcpCreate = await multiMcpCall(
            "create_project",
            { name: "Forbidden", key: "FRB", hostId: hostA.id, workspaceRoot: "~/www/forbidden" },
            { Authorization },
          );
          expect(mcpCreate.isError).toBe(true);
          expect(mcpCreate.text).toContain("owner role required");

          // Detach (REST + MCP)
          expect(
            (
              await multiRequest(`/api/projects/${project.id}`, {
                method: "PATCH",
                headers: { Authorization, "Content-Type": "application/json" },
                body: JSON.stringify({ workspaceRoot: null }),
              })
            ).status,
          ).toBe(403);
          const mcpDetach = await multiMcpCall(
            "update_project",
            { id: project.id, workspaceRoot: null },
            { Authorization },
          );
          expect(mcpDetach.isError).toBe(true);
          expect(mcpDetach.text).toContain("owner role required");

          // Reattach (REST + MCP)
          expect(
            (
              await multiRequest(`/api/projects/${project.id}`, {
                method: "PATCH",
                headers: { Authorization, "Content-Type": "application/json" },
                body: JSON.stringify({ hostId: hostB.id, workspaceRoot: "/var/www/owner-bound" }),
              })
            ).status,
          ).toBe(403);
          const mcpReattach = await multiMcpCall(
            "update_project",
            { id: project.id, hostId: hostB.id, workspaceRoot: "/var/www/owner-bound" },
            { Authorization },
          );
          expect(mcpReattach.isError).toBe(true);
          expect(mcpReattach.text).toContain("owner role required");

          // Delete project (REST + MCP)
          expect(
            (await multiRequest(`/api/projects/${project.id}`, { method: "DELETE", headers: { Authorization } }))
              .status,
          ).toBe(403);
          const mcpDelete = await multiMcpCall("delete_project", { id: project.id }, { Authorization });
          expect(mcpDelete.isError).toBe(true);
          expect(mcpDelete.text).toContain("owner role required");
        }

        // Non-member (owner of another org) is refused with 404 when targeting this org or project
        for (const reqInit of [
          {
            path: "/api/projects",
            method: "POST",
            body: { name: "CrossOrg", key: "CRO", hostId: hostA.id, workspaceRoot: "~/www/cross" },
          },
          {
            path: `/api/projects/${project.id}`,
            method: "PATCH",
            body: { workspaceRoot: null },
          },
          {
            path: `/api/projects/${project.id}`,
            method: "PATCH",
            body: { hostId: hostB.id, workspaceRoot: "/var/www/cross" },
          },
          {
            path: `/api/projects/${project.id}`,
            method: "DELETE",
          },
        ]) {
          const res = await multiRequest(reqInit.path, {
            method: reqInit.method,
            headers: {
              Authorization: outsiderAuth,
              "X-Bitig-Org": DEFAULT_ORGANISATION_ID,
              "Content-Type": "application/json",
            },
            ...(reqInit.body ? { body: JSON.stringify(reqInit.body) } : {}),
          });
          expect(res.status).toBe(404);
        }

        expect(hostAState.toolCalls).toHaveLength(0);
        expect(hostBState.toolCalls).toHaveLength(0);
        expect(await new T3D1Store(env.DB).getProjectMapping(project.id)).toMatchObject({
          projectId: project.id,
          hostId: hostA.id,
          workspaceRoot: "~/www/owner-bound",
        });
      });

      it("manages org run levels with capability validation and replacement keys, protects manual run profiles, and resolves models and options across all T3 launch paths (#BIT-186)", async () => {
        hostAState.remoteProjects = [{ id: "t3-proj-a", title: "AppA", workspaceRoot: "~/www/app-a" }];
        hostBState.remoteProjects = [{ id: "t3-proj-b", title: "AppB", workspaceRoot: "/var/www/app-b" }];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
        const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
        if (!hostA || !hostB) {
          throw new Error("Expected both Host A and Host B to be connected");
        }

        const viewerAuth = await createOrgMemberToken("viewer", false);
        const editorAuth = await createOrgMemberToken("editor", false);
        const outsiderAuth = await createOutsiderOwnerToken();

        // 1. GET /api/orgs/:id/run-levels seeds default levels (cheap, standard, strong) and allows members to read
        const getLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          headers: { Authorization: viewerAuth },
        });
        expect(getLevelsRes.status).toBe(200);
        const initialLevels = await getLevelsRes.json<{
          levels: { key: string; label: string; description: string; order: number }[];
          models: unknown[];
        }>();
        expect(initialLevels.levels.map((l) => l.key)).toEqual(["cheap", "standard", "strong"]);
        expect(initialLevels.models).toEqual([]);

        // Non-owners (viewer, editor) cannot PUT /api/orgs/:id/run-levels (403); outsiders get 404
        for (const Authorization of [viewerAuth, editorAuth]) {
          const putForbidden = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
            method: "PUT",
            headers: { Authorization, "Content-Type": "application/json" },
            body: JSON.stringify({ levels: initialLevels.levels, models: [] }),
          });
          expect(putForbidden.status).toBe(403);
        }
        const outsiderLevelsGet = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          headers: { Authorization: outsiderAuth },
        });
        expect(outsiderLevelsGet.status).toBe(404);
        const outsiderLevelsPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
          body: JSON.stringify({ levels: initialLevels.levels, models: [] }),
        });
        expect(outsiderLevelsPut.status).toBe(404);

        // 2. PUT /api/orgs/:id/run-levels validates models and options against orchestrator_capabilities
        const invalidModelRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: initialLevels.levels,
            models: [
              {
                levelKey: "cheap",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "non-existent-model",
              },
            ],
          }),
        });
        expect(invalidModelRes.status).toBe(400);
        expect((await invalidModelRes.json<{ message: string }>()).message).toContain(
          "not available in orchestrator_capabilities",
        );

        const invalidOptionRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: initialLevels.levels,
            models: [
              {
                levelKey: "cheap",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "extreme" }],
              },
            ],
          }),
        });
        expect(invalidOptionRes.status).toBe(400);
        expect((await invalidOptionRes.json<{ message: string }>()).message).toContain(
          "Option value \"effort=extreme\" is not supported",
        );

        // Save valid levels and model mappings (low mapped on Host A only; med mapped as org default; high mapped on Host A with effort=high)
        const validLevelsPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "low", label: "Low", description: "Small edits", order: 0 },
              { key: "med", label: "Medium", description: "Standard features", order: 1 },
              { key: "high", label: "High", description: "Complex architecture", order: 2 },
            ],
            models: [
              {
                levelKey: "low",
                hostId: hostA.id,
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "med",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "medium" }],
              },
              {
                levelKey: "high",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
          }),
        });
        expect(validLevelsPut.status).toBe(200);
        const savedLevelsBody = await validLevelsPut.json<{
          levels: { key: string }[];
          models: { levelKey: string; hostId?: string; model: string }[];
        }>();
        expect(savedLevelsBody.levels.map((l) => l.key)).toEqual(["low", "med", "high"]);
        expect(savedLevelsBody.models).toHaveLength(3);

        // MCP list_run_levels returns the organisation's levels and descriptions
        const mcpLevels = await multiMcpCall("list_run_levels", {});
        expect(mcpLevels.isError).toBeFalsy();
        expect(JSON.parse(mcpLevels.text)).toEqual([
          { key: "low", label: "Low", description: "Small edits", order: 0 },
          {
            key: "med",
            label: "Medium",
            description: "Standard features",
            order: 1,
            selection: {
              providerInstanceId: "prov-claude",
              model: "claude-opus-4-7",
              options: [{ id: "effort", value: "medium" }],
            },
          },
          { key: "high", label: "High", description: "Complex architecture", order: 2 },
        ]);

        // 3. Create projects on Host A and Host B and configure project run settings
        const projA = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "App A", key: "APA" }),
          })
        ).json<Project>();
        await multiRequest(`/api/t3/mappings/${projA.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-a", t3ProjectTitle: "AppA" }),
        });

        const projB = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "App B", key: "APB" }),
          })
        ).json<Project>();
        await multiRequest(`/api/t3/mappings/${projB.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-b", t3ProjectTitle: "AppB" }),
        });

        // Project run settings: viewer cannot write (403), editor/owner can write, unknown level rejected (400)
        expect(
          (
            await multiRequest(`/api/projects/${projA.id}/run-settings`, {
              method: "PUT",
              headers: { Authorization: viewerAuth, "Content-Type": "application/json" },
              body: JSON.stringify({ defaultRunLevel: "med" }),
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await multiRequest(`/api/projects/${projA.id}/run-settings`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ defaultRunLevel: "unknown-level" }),
            })
          ).status,
        ).toBe(400);

        const putProjSettings = await multiRequest(`/api/projects/${projA.id}/run-settings`, {
          method: "PUT",
          headers: { Authorization: editorAuth, "Content-Type": "application/json" },
          body: JSON.stringify({
            defaultRunLevel: "med",
            serialPaths: ["packages/storage-d1/migrations/**"],
            maxParallelChildren: 4,
          }),
        });
        expect(putProjSettings.status).toBe(200);
        expect(await putProjSettings.json()).toMatchObject({
          projectId: projA.id,
          defaultRunLevel: "med",
          serialPaths: ["packages/storage-d1/migrations/**"],
          maxParallelChildren: 4,
        });

        // 4. Task run profiles: MCP add_task/update_task vs REST PUT /api/tasks/:id/run-profile (manual lock)
        const mcpAdded = await multiMcpCall("add_task", {
          projectId: projA.id,
          title: "Agent profiled task",
          runProfile: {
            level: "low",
            touches: ["src/index.ts"],
            parallelSafe: true,
            reason: "Agent initial estimate",
          },
        });
        expect(mcpAdded.isError).toBeFalsy();
        const task1 = JSON.parse(mcpAdded.text) as Task & {
          runProfile: { level: string; source: string; touches: string[]; parallelSafe: boolean; reason: string };
        };
        expect(task1.runProfile).toMatchObject({
          level: "low",
          touches: ["src/index.ts"],
          parallelSafe: true,
          reason: "Agent initial estimate",
          source: "agent",
        });

        // Approve task1 so it can be launched
        await multiRequest(`/api/tasks/${task1.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingApproval: null }),
        });

        // Person sets run profile via PUT /api/tasks/:id/run-profile -> stored as source: "manual"
        const manualPut = await multiRequest(`/api/tasks/${task1.id}/run-profile`, {
          method: "PUT",
          headers: { Authorization: editorAuth, "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "high",
            touches: ["apps/worker/**"],
            parallelSafe: false,
            reason: "Human escalated to high",
          }),
        });
        expect(manualPut.status).toBe(200);
        const manualBody = await manualPut.json<{
          profile: { level: string; source: string; reason: string };
          resolved: {
            source: string;
            levelKey: string;
            selection: { providerInstanceId: string; model: string; options: { id: string; value: string }[] };
          };
        }>();
        expect(manualBody.profile).toMatchObject({
          level: "high",
          source: "manual",
          reason: "Human escalated to high",
        });
        expect(manualBody.resolved).toMatchObject({
          source: "profile_level",
          levelKey: "high",
          selection: {
            providerInstanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
          },
        });

        // Task cards read every profile in the organisation and its levels in one request (#BIT-188)
        const listRes = await multiRequest("/api/t3/run-profiles");
        expect(listRes.status).toBe(200);
        const listBody = await listRes.json<{
          profiles: { taskId: string; level?: string; source: string }[];
          levels: { key: string }[];
        }>();
        expect(listBody.profiles).toContainEqual(
          expect.objectContaining({ taskId: task1.id, level: "high", source: "manual" }),
        );
        expect(listBody.levels.map((l) => l.key)).toContain("high");

        // Agent update_task with runProfile must NOT overwrite the manual profile
        const agentAttempt = await multiMcpCall("update_task", {
          id: task1.id,
          runProfile: {
            level: "low",
            parallelSafe: true,
            reason: "Agent tries to downgrade",
          },
        });
        expect(agentAttempt.isError).toBeFalsy();
        const mcpGot = await multiMcpCall("get_task", { id: task1.id });
        expect(mcpGot.isError).toBeFalsy();
        expect(JSON.parse(mcpGot.text)).toMatchObject({
          runProfile: {
            level: "high",
            source: "manual",
            reason: "Human escalated to high",
          },
          resolvedModel: {
            providerInstanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
            source: "profile_level",
            levelKey: "high",
          },
        });

        // Outsider cannot read or write task run profile or project run settings (404)
        expect(
          (
            await multiRequest(`/api/tasks/${task1.id}/run-profile`, {
              headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
            })
          ).status,
        ).toBe(404);
        expect(
          (
            await multiRequest(`/api/projects/${projA.id}/run-settings`, {
              headers: { Authorization: outsiderAuth, "X-Bitig-Org": DEFAULT_ORGANISATION_ID },
            })
          ).status,
        ).toBe(404);

        // 5. Removing a level in use requires a replacement key
        const removeWithoutReplacement = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "low", label: "Low", description: "Small edits", order: 0 },
              { key: "med", label: "Medium", description: "Standard features", order: 1 },
            ],
            models: [],
          }),
        });
        expect(removeWithoutReplacement.status).toBe(400);

        // Removing with replacementKey migrates references and succeeds, then restore "high" for launch tests
        const removeWithReplacement = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "low", label: "Low", description: "Small edits", order: 0 },
              { key: "med", label: "Medium", description: "Standard features", order: 1 },
            ],
            models: [],
            replacementKeys: { high: "med" },
          }),
        });
        expect(removeWithReplacement.status).toBe(200);
        const migratedProfile = await (
          await multiRequest(`/api/tasks/${task1.id}/run-profile`)
        ).json<{ profile: { level: string } }>();
        expect(migratedProfile.profile.level).toBe("med");

        // Restore low/med/high and set task1 back to high
        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "low", label: "Low", description: "Small edits", order: 0 },
              { key: "med", label: "Medium", description: "Standard features", order: 1 },
              { key: "high", label: "High", description: "Complex architecture", order: 2 },
            ],
            models: [
              {
                levelKey: "low",
                hostId: hostA.id,
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "med",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "medium" }],
              },
              {
                levelKey: "high",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
          }),
        });
        await multiRequest(`/api/tasks/${task1.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: "high" }),
        });

        // 6. Launch path 1: Start in T3 button (POST /api/tasks/:id/t3-run) uses profile_level and passes options to t3_thread_launch
        hostAState.toolCalls.length = 0;
        hostAState.launchThreadId = "thread-task-level";
        const launch1Res = await multiRequest(`/api/tasks/${task1.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(launch1Res.status).toBe(201);
        const launch1Body = await launch1Res.json<{ run: AgentRun }>();
        expect(launch1Body.run).toMatchObject({
          taskId: task1.id,
          model: "claude-opus-4-7",
          providerInstanceId: "prov-claude",
          modelOptions: [{ id: "effort", value: "high" }],
          modelSource: "profile_level",
          levelKey: "high",
        });
        expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
          modelSelection: {
            instanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
          },
        });

        // 7. Launch path 2: Project default level when task has no profile
        const taskProjDefault = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projA.id, title: "Uses project default" }),
          })
        ).json<Task>();
        hostAState.toolCalls.length = 0;
        hostAState.launchThreadId = "thread-proj-level";
        const launch2Res = await multiRequest(`/api/tasks/${taskProjDefault.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(launch2Res.status).toBe(201);
        expect((await launch2Res.json<{ run: AgentRun }>()).run).toMatchObject({
          taskId: taskProjDefault.id,
          model: "claude-opus-4-7",
          providerInstanceId: "prov-claude",
          modelOptions: [{ id: "effort", value: "medium" }],
          modelSource: "project_default_level",
          levelKey: "med",
        });
        expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
          modelSelection: {
            instanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "medium" }],
          },
        });

        // 8. Launch path 3: MCP start_t3_thread with explicit level override and child session parentTaskId
        const childTask = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projA.id, title: "Child task", parentId: task1.id }),
          })
        ).json<Task>();
        await multiMcpCall("report_t3_git_metadata", {
          taskId: task1.id,
          runId: launch1Body.run.id,
          threadId: "thread-task-level",
          metadata: {
            branch: "bitig/T1",
            headSha: "0000000000000000000000000000000000000001",
            worktreePath: "/tmp/worktrees/t1",
            dirty: false,
          },
        });
        hostAState.toolCalls.length = 0;
        hostAState.launchThreadId = "thread-child-level";
        const mcpStartChild = await multiMcpCall("start_t3_thread", {
          taskId: childTask.id,
          parentTaskId: task1.id,
          level: "low",
        });
        expect(mcpStartChild.isError).toBeFalsy();
        const childRun = (JSON.parse(mcpStartChild.text) as { run: AgentRun }).run;
        expect(childRun).toMatchObject({
          taskId: childTask.id,
          parentTaskId: task1.id,
          model: "gpt-6-sol",
          providerInstanceId: "prov-codex",
          modelOptions: [{ id: "reasoningEffort", value: "low" }],
          modelSource: "explicit_level",
          levelKey: "low",
        });
        expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
          modelSelection: {
            instanceId: "prov-codex",
            model: "gpt-6-sol",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        });

        // 9. Launch path 4: Unmapped level on target host falls back to next rule and records skippedReason
        // On Host B (projB), "low" has no hostB or default mapping, while project default "med" has an org default mapping
        await multiRequest(`/api/projects/${projB.id}/run-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ defaultRunLevel: "med" }),
        });
        const taskUnmapped = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projB.id, title: "Low on Host B" }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${taskUnmapped.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: "low" }),
        });

        hostBState.toolCalls.length = 0;
        hostBState.launchThreadId = "thread-fallback-b";
        const fallbackRes = await multiRequest(`/api/tasks/${taskUnmapped.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(fallbackRes.status).toBe(201);
        const fallbackRun = (await fallbackRes.json<{ run: AgentRun }>()).run;
        expect(fallbackRun).toMatchObject({
          taskId: taskUnmapped.id,
          hostId: hostB.id,
          model: "claude-opus-4-7",
          providerInstanceId: "prov-claude",
          modelOptions: [{ id: "effort", value: "medium" }],
          modelSource: "project_default_level",
          levelKey: "med",
        });
        expect(fallbackRun.skippedReason).toContain('Level "low" (profile_level) has no model mapped');

        // 10. Launch path 5: Queued launch (when host is offline) preserves resolved selection & options on replay
        const taskQueued = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projA.id, title: "Queued launch with level" }),
          })
        ).json<Task>();
        hostAState.failMcpConnection = true;
        const queuedRes = await multiRequest(`/api/tasks/${taskQueued.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: "high", workspaceStrategy: "worktree" }),
        });
        expect(queuedRes.status).toBe(201);
        const queuedRun = (await queuedRes.json<{ run: AgentRun; queued: boolean }>()).run;
        expect(queuedRun).toMatchObject({
          taskId: taskQueued.id,
          state: "queued",
          model: "claude-opus-4-7",
          providerInstanceId: "prov-claude",
          modelOptions: [{ id: "effort", value: "high" }],
          modelSource: "explicit_level",
          levelKey: "high",
        });

        // Reconnect Host A and trigger reconciliation via GET /api/t3/runs -> dispatches queued launch with options
        hostAState.failMcpConnection = false;
        hostAState.toolCalls.length = 0;
        hostAState.launchThreadId = "thread-replayed-high";
        const replayRes = await multiRequest("/api/t3/runs");
        expect(replayRes.status).toBe(200);
        expect(hostAState.toolCalls.find((c) => c.name === "t3_thread_launch")?.arguments).toMatchObject({
          modelSelection: {
            instanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
          },
        });
        const replayedStored = await new T3D1Store(env.DB).getAgentRunByTaskId(taskQueued.id);
        expect(replayedStored).toMatchObject({
          threadId: "thread-replayed-high",
          model: "claude-opus-4-7",
          providerInstanceId: "prov-claude",
          modelOptions: [{ id: "effort", value: "high" }],
          modelSource: "explicit_level",
          levelKey: "high",
        });
      });

      it("validates AI router URLs and models, builds dynamic level rubrics without model names or comments/attachments, and supports cloudflare-run and openai styles (#BIT-187)", async () => {
        // 1. URL validation & SSRF protection
        expect(
          validateAiRouterBaseUrl(
            "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/",
          ),
        ).toBe(
          "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
        );
        expect(
          buildAiRouterEndpointUrl(
            "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
            "@cf/cloudflare/clef",
            "cloudflare-run",
          ),
        ).toBe(
          "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/@cf/cloudflare/clef",
        );
        expect(
          buildAiRouterEndpointUrl(
            "https://gateway.ai.cloudflare.com/v1/acc/gw/compat",
            "@cf/cloudflare/clef",
            "openai",
          ),
        ).toBe("https://gateway.ai.cloudflare.com/v1/acc/gw/compat/chat/completions");

        for (const badHost of [
          "localhost",
          "api.localhost",
          "service.local",
          "db.internal",
          "127.0.0.1",
          "10.0.0.5",
          "172.16.0.1",
          "192.168.1.10",
          "169.254.169.254",
          "0.0.0.0",
          "[::1]",
          "[fe80::1]",
          "[fd00::1]",
          "singlelabel",
        ]) {
          expect(isPrivateOrLoopbackHost(badHost)).toBe(true);
          expect(() => validateAiRouterBaseUrl(`https://${badHost}/ai/run`)).toThrow();
        }
        expect(() => validateAiRouterBaseUrl("http://api.cloudflare.com/ai/run")).toThrow();
        expect(() => validateAiRouterBaseUrl("https://user:pass@api.cloudflare.com/ai/run")).toThrow();
        expect(() => validateAiRouterBaseUrl("https://api.cloudflare.com/ai/run?foo=bar")).toThrow();

        // 2. Rubric & JSON schema dynamically reflect custom levels and effort options, and never mention mapped models
        const customLevels = [
          {
            key: "nano",
            label: "Nano",
            description: "One-line typo and copy fixes",
            order: 0,
            selection: {
              providerInstanceId: "prov-codex",
              model: "gpt-6-sol",
              options: [{ id: "reasoningEffort", value: "low" }],
            },
          },
          {
            key: "architect",
            label: "Architect",
            description: "Multi-package architectural changes",
            order: 1,
            selection: {
              providerInstanceId: "prov-claude",
              model: "claude-opus-4-7",
              options: [{ id: "effort", value: "high" }],
            },
          },
        ];

        const built = buildRouterRequest(
          {
            title: "Fix typo in README",
            description: "Correct spelling of organisation in README.md",
            checklist: [{ text: "Fix spelling", done: false }],
            labels: ["docs"],
          },
          {
            levels: customLevels,
            effortValuesByLevel: {
              nano: ["low", "medium"],
              architect: ["medium", "high"],
            },
            serialPaths: ["packages/storage-d1/migrations/**"],
            repoMap: ["apps/worker", "packages/core"],
          },
        );
        if (!built) {
          throw new Error("Expected built router request");
        }
        const sysPrompt = built.messages[0].content;
        expect(sysPrompt).toContain('1. "nano" — Nano: One-line typo and copy fixes');
        expect(sysPrompt).toContain('2. "architect" — Architect: Multi-package architectural changes');
        // Never names a model in the rubric or user payload
        expect(sysPrompt).not.toContain("gpt-6-sol");
        expect(sysPrompt).not.toContain("claude-opus-4-7");
        expect(built.messages[1].content).not.toContain("gpt-6-sol");
        expect(built.messages[1].content).not.toContain("claude-opus-4-7");
        expect((built.jsonSchema.properties.level as { enum: string[] }).enum).toEqual([
          "nano",
          "architect",
        ]);

        // 3. Direct HttpRunProfileRouter test for both cloudflare-run and openai styles, plus rejection of invalid keys/efforts/low confidence
        const capturedCalls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
        const cfRouter = new HttpRunProfileRouter({
          baseUrl:
            "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
          model: "@cf/cloudflare/clef",
          apiToken: "cf-secret-token-9876",
          apiStyle: "cloudflare-run",
          fetchFn: async (input, init) => {
            const req = input instanceof Request ? input : new Request(input, init);
            capturedCalls.push({
              url: req.url,
              auth: req.headers.get("Authorization"),
              body: JSON.parse(await req.text()) as Record<string, unknown>,
            });
            return new Response(
              JSON.stringify({
                success: true,
                result: {
                  response: {
                    level: "nano",
                    effort: "low",
                    touches: ["./README.md"],
                    parallelSafe: true,
                    reason: "Simple documentation fix in README.",
                    confidence: 0.94,
                  },
                },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          },
        });

        const cfSuggestion = await cfRouter.suggest(
          { title: "Fix typo in README", description: "Update README.md" },
          {
            levels: customLevels,
            effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
          },
        );
        expect(cfSuggestion).toEqual({
          ok: true,
          suggestion: {
            level: "nano",
            effort: "low",
            touches: ["README.md"],
            parallelSafe: true,
            reason: "Simple documentation fix in README.",
            confidence: 0.94,
          },
        });
        expect(capturedCalls).toHaveLength(1);
        expect(capturedCalls[0]?.url).toBe(
          "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run/@cf/cloudflare/clef",
        );
        expect(capturedCalls[0]?.auth).toBe("Bearer cf-secret-token-9876");

        // OpenAI /chat/completions style
        const openAiCalls: { url: string; body: Record<string, unknown> }[] = [];
        const openAiRouter = new HttpRunProfileRouter({
          baseUrl: "https://gateway.ai.cloudflare.com/v1/acc/gw/compat",
          model: "@cf/cloudflare/clef",
          apiToken: "oa-secret-token-1234",
          apiStyle: "openai",
          fetchFn: async (input, init) => {
            const req = input instanceof Request ? input : new Request(input, init);
            openAiCalls.push({
              url: req.url,
              body: JSON.parse(await req.text()) as Record<string, unknown>,
            });
            return new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        level: "architect",
                        effort: "high",
                        touches: ["packages/core/**", "apps/worker/**"],
                        parallelSafe: false,
                        reason: "Cross-package domain and worker changes.",
                        confidence: 0.88,
                      }),
                    },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          },
        });

        const oaSuggestion = await openAiRouter.suggest(
          { title: "Refactor domain and worker", description: "Cross-cutting" },
          {
            levels: customLevels,
            effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
          },
        );
        expect(oaSuggestion).toEqual({
          ok: true,
          suggestion: {
            level: "architect",
            effort: "high",
            touches: ["packages/core/**", "apps/worker/**"],
            parallelSafe: false,
            reason: "Cross-package domain and worker changes.",
            confidence: 0.88,
          },
        });
        expect(openAiCalls).toHaveLength(1);
        expect(openAiCalls[0]?.url).toBe(
          "https://gateway.ai.cloudflare.com/v1/acc/gw/compat/chat/completions",
        );
        expect(openAiCalls[0]?.body.model).toBe("@cf/cloudflare/clef");

        // Rejects unknown level key, effort not supported by that level, or low confidence
        for (const { payload: badPayload, failure } of [
          {
            payload: {
              level: "cheap", // not in [nano, architect]
              touches: ["README.md"],
              parallelSafe: true,
              reason: "Wrong level key",
              confidence: 0.9,
            },
            failure: { reason: "validation_failed", field: "level" },
          },
          {
            payload: {
              level: "nano",
              effort: "high", // nano only offers [low, medium]
              touches: ["README.md"],
              parallelSafe: true,
              reason: "Unsupported effort for nano",
              confidence: 0.9,
            },
            failure: { reason: "validation_failed", field: "effort" },
          },
          {
            payload: {
              level: "nano",
              touches: ["README.md"],
              parallelSafe: true,
              reason: "Low confidence",
              confidence: 0.2,
            },
            failure: { reason: "low_confidence", confidence: 0.2 },
          },
        ]) {
          const badRouter = new HttpRunProfileRouter({
            baseUrl: "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run",
            model: "@cf/cloudflare/clef",
            apiToken: "token",
            fetchFn: () =>
              Promise.resolve(
                new Response(JSON.stringify({ success: true, result: { response: badPayload } }), {
                  status: 200,
                }),
              ),
          });
          expect(
            await badRouter.suggest(
              { title: "Test" },
              {
                levels: customLevels,
                effortValuesByLevel: { nano: ["low", "medium"], architect: ["medium", "high"] },
              },
            ),
          ).toEqual({ ok: false, failure });
        }
      });

      it("classifies every reason the AI router gives no suggestion (#BIT-208)", async () => {
        const endpoint = "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
        const levels = [
          {
            key: "nano",
            label: "Nano",
            description: "Tiny",
            order: 0,
            selection: { providerInstanceId: "prov-codex", model: "gpt-6-sol", options: [{ id: "reasoningEffort", value: "low" }] },
          },
          {
            key: "architect",
            label: "Architect",
            description: "Hard",
            order: 1,
            selection: { providerInstanceId: "prov-claude", model: "claude-opus-4-7", options: [{ id: "effort", value: "high" }] },
          },
        ];
        const context = { levels };
        const task = { title: "Classify failures" };
        const respondWith = (body: unknown, status = 200): typeof fetch => () =>
          Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
        const routerWith = (
          fetchFn: typeof fetch,
          overrides: { baseUrl?: string; apiToken?: string; enabled?: boolean; model?: string; timeoutMs?: number } = {},
        ) =>
          new HttpRunProfileRouter({
            baseUrl: overrides.baseUrl ?? endpoint,
            model: overrides.model ?? "@cf/cloudflare/clef",
            apiToken: overrides.apiToken ?? "token",
            enabled: overrides.enabled ?? true,
            fetchFn,
            ...(overrides.timeoutMs !== undefined ? { timeoutMs: overrides.timeoutMs } : {}),
          });
        const validPayload = {
          success: true,
          result: {
            response: { level: "nano", touches: ["README.md"], parallelSafe: true, reason: "Doc fix", confidence: 0.9 },
          },
        };

        expect(await routerWith(respondWith(validPayload), { enabled: false }).suggest(task, context)).toEqual({
          ok: false,
          failure: { reason: "router_disabled" },
        });
        expect(await routerWith(respondWith(validPayload), { apiToken: "" }).suggest(task, context)).toEqual({
          ok: false,
          failure: { reason: "no_token" },
        });
        expect(await routerWith(respondWith(validPayload), { baseUrl: "" }).suggest(task, context)).toEqual({
          ok: false,
          failure: { reason: "not_configured" },
        });
        expect(
          await routerWith(respondWith(validPayload), { baseUrl: "http://insecure.example.com" }).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "invalid_endpoint" } });
        expect(await routerWith(respondWith(validPayload)).suggest(task, { levels: [] })).toEqual({
          ok: false,
          failure: { reason: "no_run_levels" },
        });
        expect(await routerWith(respondWith("upstream down", 503)).suggest(task, context)).toEqual({
          ok: false,
          // `detail` is the truncated response body, kept for server logs only (#BIT-210).
          failure: { reason: "http_error", status: 503, detail: "upstream down" },
        });
        expect(
          await routerWith(
            async (_input, init) =>
              new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => {
                  reject(new Error("aborted"));
                });
              }),
            { timeoutMs: 1 },
          ).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "timeout" } });
        const cancelled = new AbortController();
        cancelled.abort();
        expect(await routerWith(respondWith(validPayload)).suggest(task, { ...context, signal: cancelled.signal })).toEqual({
          ok: false,
          failure: { reason: "aborted" },
        });
        expect(
          await routerWith(() => Promise.reject(new TypeError("fetch failed"))).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "network_error" } });
        expect(await routerWith(respondWith("<html>not json</html>")).suggest(task, context)).toEqual({
          ok: false,
          failure: { reason: "bad_response_shape" },
        });
        expect(
          await routerWith(respondWith({ success: true, result: { response: "not json at all" } })).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "bad_response_shape" } });
        expect(
          await routerWith(respondWith({ success: true, result: { response: { level: "nano" } } })).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "validation_failed", field: "touches" } });
        expect(
          await routerWith(
            respondWith({ success: true, result: { response: { ...validPayload.result.response, extra: "x" } } }),
          ).suggest(task, context),
        ).toEqual({ ok: false, failure: { reason: "validation_failed", field: "unexpectedKey" } });
        const aboveMinimumConfidence = await routerWith(
          respondWith({ success: true, result: { response: { ...validPayload.result.response, confidence: 0.6 } } }),
        ).suggest(task, context);
        expect(aboveMinimumConfidence).toMatchObject({ ok: true, suggestion: { level: "nano", confidence: 0.6 } });
      });

      it("manages per-org AI router settings (owners only, token encryption & masking, org isolation), runs router on task approval and on-demand (REST & MCP), falls back on failure, and offers nextLevelUp on failed or needsHuman runs (#BIT-187)", async () => {
        const ROUTER_CF_BASE =
          "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
        const ROUTER_OPENAI_BASE = "https://gateway.ai.cloudflare.com/v1/acc/gw/compat";
        const ROUTER_SECRET_TOKEN = "cf_SuperSecretRouterToken_AbCd9876";

        const routerCalls: {
          url: string;
          auth: string | null;
          body: {
            model?: string;
            messages: { role: string; content: string }[];
            response_format?: Record<string, unknown>;
          };
        }[] = [];
        let routerResponder: (url: string, body: unknown) => Promise<Response> | Response = () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                response: {
                  level: "fast",
                  effort: "low",
                  touches: ["packages/core/src/**"],
                  parallelSafe: true,
                  reason: "Scoped update inside packages/core.",
                  confidence: 0.91,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        hostAState.remoteProjects = [{ id: "t3-proj-a", title: "AppA", workspaceRoot: "~/www/app-a" }];
        const fetchA = createMockT3Fetch(hostAState);
        const routerFetch: typeof fetch = async (input, init) => {
          const req = input instanceof Request ? input : new Request(input, init);
          const url = new URL(req.url);
          if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
          if (
            req.url.startsWith(ROUTER_CF_BASE) ||
            req.url.startsWith(ROUTER_OPENAI_BASE)
          ) {
            const parsedBody = JSON.parse(await req.clone().text()) as {
              model?: string;
              messages: { role: string; content: string }[];
              response_format?: Record<string, unknown>;
            };
            routerCalls.push({
              url: req.url,
              auth: req.headers.get("Authorization"),
              body: parsedBody,
            });
            return await routerResponder(req.url, parsedBody);
          }
          return new Response("Unknown origin", { status: 404 });
        };
        multiApp = createApp({ t3Fetch: routerFetch });

        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) {
          throw new Error("Expected connected host A");
        }

        const viewerAuth = await createOrgMemberToken("viewer", false);
        const editorAuth = await createOrgMemberToken("editor", false);
        const outsiderAuth = await createOutsiderOwnerToken();

        // 1. Configure custom run levels for the organisation: fast -> balanced -> deep
        const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "fast", label: "Fast", description: "Quick isolated edits", order: 0 },
              { key: "balanced", label: "Balanced", description: "Standard feature work", order: 1 },
              { key: "deep", label: "Deep", description: "Architectural and security work", order: 2 },
            ],
            models: [
              {
                levelKey: "fast",
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "balanced",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "medium" }],
              },
              {
                levelKey: "deep",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
            replacementKeys: {
              cheap: "fast",
              standard: "balanced",
              strong: "deep",
            },
          }),
        });
        expect(putLevelsRes.status).toBe(200);

        // 2. Permissions on /api/orgs/:id/ai-router: owners only (viewer & editor get 403, outsider gets 404)
        for (const Authorization of [viewerAuth, editorAuth]) {
          expect(
            (
              await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
                headers: { Authorization },
              })
            ).status,
          ).toBe(403);
          expect(
            (
              await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
                method: "PUT",
                headers: { Authorization, "Content-Type": "application/json" },
                body: JSON.stringify({
                  baseUrl: ROUTER_CF_BASE,
                  model: "@cf/cloudflare/clef",
                  apiToken: ROUTER_SECRET_TOKEN,
                  enabled: true,
                }),
              })
            ).status,
          ).toBe(403);
          expect(
            (
              await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
                method: "POST",
                headers: { Authorization, "Content-Type": "application/json" },
                body: JSON.stringify({}),
              })
            ).status,
          ).toBe(403);
          expect(
            (
              await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
                method: "DELETE",
                headers: { Authorization },
              })
            ).status,
          ).toBe(403);
        }
        expect(
          (
            await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
              headers: { Authorization: outsiderAuth },
            })
          ).status,
        ).toBe(404);

        // 3. Initial GET returns unconfigured / not set
        const initialGetRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`);
        expect(initialGetRes.status).toBe(200);
        expect(await initialGetRes.json()).toEqual({
          orgId: DEFAULT_ORGANISATION_ID,
          baseUrl: "",
          model: "",
          apiStyle: "cloudflare-run",
          hasToken: false,
          tokenStatus: "not set",
          enabled: false,
          configured: false,
        });

        // 4. Rejects non-https and private/loopback baseUrl on PUT and POST /test
        for (const badUrl of [
          "http://api.cloudflare.com/client/v4/accounts/123/ai/run",
          "https://127.0.0.1/ai/run",
          "https://localhost:8787/ai/run",
          "https://10.0.0.1/ai/run",
          "https://192.168.1.1/ai/run",
          "https://router.internal/ai/run",
        ]) {
          const badPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              baseUrl: badUrl,
              model: "@cf/cloudflare/clef",
              apiToken: ROUTER_SECRET_TOKEN,
              enabled: true,
            }),
          });
          expect(badPut.status).toBe(400);
        }

        // 5. PUT valid settings encrypts token in D1 and never returns plaintext token (only tokenStatus: "set" and tokenLast4: "9876")
        const putRouterRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseUrl: ROUTER_CF_BASE,
            model: "@cf/cloudflare/clef",
            apiToken: ROUTER_SECRET_TOKEN,
            apiStyle: "cloudflare-run",
            enabled: true,
          }),
        });
        expect(putRouterRes.status).toBe(200);
        const putRouterText = await putRouterRes.text();
        expect(putRouterText).not.toContain(ROUTER_SECRET_TOKEN);
        const putRouterBody = JSON.parse(putRouterText) as Record<string, unknown>;
        expect(putRouterBody).toMatchObject({
          orgId: DEFAULT_ORGANISATION_ID,
          baseUrl: ROUTER_CF_BASE,
          model: "@cf/cloudflare/clef",
          apiStyle: "cloudflare-run",
          hasToken: true,
          tokenStatus: "set",
          tokenLast4: "9876",
          enabled: true,
          configured: true,
        });
        expect(putRouterBody).not.toHaveProperty("apiToken");
        expect(putRouterBody).not.toHaveProperty("encryptedApiToken");

        // Verify D1 record is AES-GCM encrypted and isolated from other organisations
        const rawRecord = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).getAiRouterSettingsRecord();
        if (!rawRecord?.encryptedApiToken || !rawRecord.tokenIv) {
          throw new Error("Expected encrypted AI router token record in D1");
        }
        expect(rawRecord.encryptedApiToken).not.toContain(ROUTER_SECRET_TOKEN);
        expect(
          await decryptT3Token(
            {
              ciphertext: rawRecord.encryptedApiToken,
              iv: rawRecord.tokenIv,
            },
            TEST_T3_ENCRYPTION_KEY,
          ),
        ).toBe(ROUTER_SECRET_TOKEN);
        expect(
          await new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000099").getAiRouterSettings(),
        ).toBeUndefined();

        // 6. POST /api/orgs/:id/ai-router/test sends a tiny request using stored encrypted token and reports success or error without leaking token
        routerCalls.length = 0;
        const testOkRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(testOkRes.status).toBe(200);
        const testOkBody = await testOkRes.json<{ ok: boolean; status: number; suggestion: { level: string } }>();
        expect(testOkBody.ok).toBe(true);
        expect(testOkBody.suggestion.level).toBe("fast");
        expect(routerCalls).toHaveLength(1);
        expect(routerCalls[0]?.url).toBe(`${ROUTER_CF_BASE}/@cf/cloudflare/clef`);
        expect(routerCalls[0]?.auth).toBe(`Bearer ${ROUTER_SECRET_TOKEN}`);

        // If upstream fails and echoes token in error text, test endpoint redacts it
        routerResponder = () =>
          new Response(`Upstream error for token ${ROUTER_SECRET_TOKEN}`, { status: 502 });
        const testFailRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(testFailRes.status).toBe(200);
        const testFailText = await testFailRes.text();
        expect(testFailText).not.toContain(ROUTER_SECRET_TOKEN);
        expect(JSON.parse(testFailText)).toMatchObject({
          ok: false,
          status: 502,
        });

        // Restore responder
        routerResponder = () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                response: {
                  level: "fast",
                  effort: "low",
                  touches: ["packages/core/src/**"],
                  parallelSafe: true,
                  reason: "Scoped update inside packages/core.",
                  confidence: 0.91,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        // 7. Create project with defaultRunLevel: "balanced" and serialPaths
        const proj = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Router Project", key: "RTR" }),
          })
        ).json<Project>();
        await multiRequest(`/api/t3/mappings/${proj.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-a", t3ProjectTitle: "AppA" }),
        });
        await multiRequest(`/api/projects/${proj.id}/run-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            defaultRunLevel: "balanced",
            serialPaths: ["packages/storage-d1/migrations/**"],
          }),
        });

        // 8. Create an unapproved task with comments & attachments; approving it triggers router automatically!
        // Verify comments and attachments are NEVER sent to the router endpoint.
        const unapprovedTask = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Add helper in core",
              description: "Add a small string helper to packages/core",
              checklist: [{ text: "Write helper", done: false }],
              labels: ["core"],
              pendingApproval: true,
            }),
          })
        ).json<Task>();

        await multiRequest(`/api/tasks/${unapprovedTask.id}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            body: "SENSITIVE_COMMENT_CONTENT_DO_NOT_SEND_TO_ROUTER",
            author: "emre",
          }),
        });
        await multiRequest(`/api/tasks/${unapprovedTask.id}/attachments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "secret-notes.md",
            content: "SENSITIVE_ATTACHMENT_CONTENT_DO_NOT_SEND_TO_ROUTER",
          }),
        });

        routerCalls.length = 0;
        const approveRes = await multiRequest(`/api/tasks/${unapprovedTask.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingApproval: null }),
        });
        expect(approveRes.status).toBe(200);

        // Router was called exactly once on approval
        expect(routerCalls).toHaveLength(1);
        const sentPayloadStr = JSON.stringify(routerCalls[0]?.body);
        expect(sentPayloadStr).not.toContain("SENSITIVE_COMMENT_CONTENT_DO_NOT_SEND_TO_ROUTER");
        expect(sentPayloadStr).not.toContain("SENSITIVE_ATTACHMENT_CONTENT_DO_NOT_SEND_TO_ROUTER");
        expect(sentPayloadStr).not.toContain("secret-notes.md");
        expect(sentPayloadStr).not.toContain("gpt-6-sol");
        expect(sentPayloadStr).not.toContain("claude-opus-4-7");
        expect(sentPayloadStr).toContain("packages/storage-d1/migrations/**");

        // Profile is stored with source: "router", level: "fast", effort: "low", and resolved model reflects effort
        const profileAfterApprove = await (
          await multiRequest(`/api/tasks/${unapprovedTask.id}/run-profile`)
        ).json<{
          profile: {
            level: string;
            effort: string;
            touches: string[];
            parallelSafe: boolean;
            source: string;
            reason: string;
            confidence: number;
          };
          resolved: {
            source: string;
            levelKey: string;
            profileSource: string;
            selection: { providerInstanceId: string; model: string; options: { id: string; value: string }[] };
          };
          routerEnabled: boolean;
        }>();
        expect(profileAfterApprove.routerEnabled).toBe(true);
        expect(profileAfterApprove.profile).toMatchObject({
          level: "fast",
          effort: "low",
          touches: ["packages/core/src/**"],
          parallelSafe: true,
          source: "router",
          reason: "Scoped update inside packages/core.",
          confidence: 0.91,
        });
        expect(profileAfterApprove.resolved).toMatchObject({
          source: "profile_level",
          levelKey: "fast",
          profileSource: "router",
          selection: {
            providerInstanceId: "prov-codex",
            model: "gpt-6-sol",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        });

        // 9. Switch org AI router to OpenAI style and test on-demand POST /api/tasks/:id/run-profile/suggest and MCP suggest_run_profile
        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseUrl: ROUTER_OPENAI_BASE,
            model: "@cf/cloudflare/clef",
            apiStyle: "openai",
            enabled: true,
          }),
        });
        routerResponder = () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      level: "balanced",
                      effort: "high",
                      touches: ["apps/worker/src/**"],
                      parallelSafe: false,
                      reason: "Touches worker routes and middleware.",
                      confidence: 0.87,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        routerCalls.length = 0;
        const onDemandRes = await multiRequest(`/api/tasks/${unapprovedTask.id}/run-profile/suggest`, {
          method: "POST",
          headers: { Authorization: editorAuth },
        });
        expect(onDemandRes.status).toBe(200);
        const onDemandBody = await onDemandRes.json<{
          stored: boolean;
          profile: { level: string; effort: string; source: string };
          resolved: { selection: { model: string; options: { id: string; value: string }[] } };
        }>();
        expect(onDemandBody.stored).toBe(true);
        expect(onDemandBody.profile).toMatchObject({
          level: "balanced",
          effort: "high",
          source: "router",
        });
        expect(onDemandBody.resolved.selection).toEqual({
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        });
        expect(routerCalls).toHaveLength(1);
        expect(routerCalls[0]?.url).toBe(`${ROUTER_OPENAI_BASE}/chat/completions`);

        // MCP suggest_run_profile also works on a new task
        const mcpTask = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: proj.id, title: "MCP router task" }),
          })
        ).json<Task>();
        const mcpSuggest = await multiMcpCall("suggest_run_profile", { taskId: mcpTask.id });
        expect(mcpSuggest.isError).toBeFalsy();
        expect(JSON.parse(mcpSuggest.text)).toMatchObject({
          stored: true,
          routerEnabled: true,
          profile: {
            level: "balanced",
            effort: "high",
            source: "router",
          },
        });

        // 10. Router never overwrites an 'agent' or 'manual' profile
        await multiMcpCall("update_task", {
          id: mcpTask.id,
          runProfile: {
            level: "fast",
            touches: ["apps/cli/**"],
            parallelSafe: true,
            reason: "Agent set fast",
          },
        });
        routerCalls.length = 0;
        const suggestOverAgent = await multiRequest(`/api/tasks/${mcpTask.id}/run-profile/suggest`, {
          method: "POST",
        });
        expect(suggestOverAgent.status).toBe(200);
        expect(await suggestOverAgent.json()).toMatchObject({
          stored: false,
          profile: {
            level: "fast",
            source: "agent",
            reason: "Agent set fast",
          },
        });
        expect(routerCalls).toHaveLength(0);

        await multiRequest(`/api/tasks/${mcpTask.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "deep",
            reason: "Human locked to deep",
          }),
        });
        const suggestOverManual = await multiMcpCall("suggest_run_profile", { taskId: mcpTask.id });
        expect(suggestOverManual.isError).toBeFalsy();
        expect(JSON.parse(suggestOverManual.text)).toMatchObject({
          stored: false,
          profile: {
            level: "deep",
            source: "manual",
            reason: "Human locked to deep",
          },
        });
        expect(routerCalls).toHaveLength(0);

        // 11. Failure, non-2xx, invalid JSON, or low confidence stores no profile so project default level ("balanced") applies
        routerResponder = () => new Response("Internal Server Error", { status: 500 });
        const fallbackTask = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: proj.id, title: "Router fails on this task" }),
          })
        ).json<Task>();
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const failedSuggestRes = await multiRequest(
          `/api/tasks/${fallbackTask.id}/run-profile/suggest`,
          { method: "POST" },
        );
        expect(failedSuggestRes.status).toBe(200);
        // Logged with the classification only: never the token or the response body (#BIT-208)
        expect(warnSpy).toHaveBeenCalledWith(
          "AI run-profile router returned no suggestion",
          expect.objectContaining({ taskId: fallbackTask.id, reason: "http_error", status: 500 }),
        );
        expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(ROUTER_SECRET_TOKEN);
        warnSpy.mockRestore();
        expect(await failedSuggestRes.json()).toMatchObject({
          stored: false,
          profile: null,
          suggestion: null,
          suggestionFailure: { reason: "http_error", status: 500 },
          resolved: {
            source: "project_default_level",
            levelKey: "balanced",
            selection: {
              providerInstanceId: "prov-claude",
              model: "claude-opus-4-7",
              options: [{ id: "effort", value: "medium" }],
            },
          },
        });

        // 12. Failed runs or needsHuman on a lower level offer nextLevelUp ("Retry on the next level up") without automatic escalation
        // unapprovedTask has profile level "balanced"; launch it, then mark its run as failed
        hostAState.launchThreadId = "thread-low-failed";
        const launchLowRes = await multiRequest(`/api/tasks/${unapprovedTask.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level: "fast", workspaceStrategy: "worktree" }),
        });
        expect(launchLowRes.status).toBe(201);

        // Simulate run ending failed on level "fast"
        hostAState.threadStatus = "idle";
        hostAState.recentRunStatus = "failed";
        const liveFailedRes = await multiRequest(`/api/tasks/${unapprovedTask.id}/t3-run`);
        expect(liveFailedRes.status).toBe(200);
        const liveFailedBody = await liveFailedRes.json<T3TaskRunLiveResponse>();
        expect(liveFailedBody.run?.state).toBe("failed");
        expect(liveFailedBody.nextLevelUp).toMatchObject({
          key: "balanced",
          label: "Balanced",
          order: 1,
        });
        // No automatic escalation launch happened
        expect(hostAState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);

        // Also when a task sets needsHuman on level "balanced", GET /:id/run-profile and MCP get_task offer nextLevelUp: "deep"
        await multiRequest(`/api/tasks/${fallbackTask.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ needsHuman: "Need clarification on edge case" }),
        });
        const needsHumanProfileRes = await multiRequest(`/api/tasks/${fallbackTask.id}/run-profile`);
        expect(needsHumanProfileRes.status).toBe(200);
        expect(await needsHumanProfileRes.json()).toMatchObject({
          nextLevelUp: {
            key: "deep",
            label: "Deep",
            order: 2,
          },
        });
        const mcpNeedsHumanTask = await multiMcpCall("get_task", { id: fallbackTask.id });
        expect(JSON.parse(mcpNeedsHumanTask.text)).toMatchObject({
          nextLevelUp: {
            key: "deep",
            label: "Deep",
          },
        });

        // When already on highest level ("deep"), nextLevelUp is undefined
        await multiRequest(`/api/tasks/${mcpTask.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ needsHuman: "Already at highest level" }),
        });
        const highestProfileRes = await multiRequest(`/api/tasks/${mcpTask.id}/run-profile`);
        expect(highestProfileRes.status).toBe(200);
        expect((await highestProfileRes.json<{ nextLevelUp?: unknown }>()).nextLevelUp).toBeUndefined();

        // 13. DELETE /api/orgs/:id/ai-router clears settings and turns router off
        const delRouterRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "DELETE",
        });
        expect(delRouterRes.status).toBe(200);
        expect(await delRouterRes.json()).toMatchObject({
          orgId: DEFAULT_ORGANISATION_ID,
          hasToken: false,
          tokenStatus: "not set",
          enabled: false,
          configured: false,
        });
      });

      it("exposes umbrella children status, batch confirmation preview, start-ready, stop-all, and live umbrellaChildren with RBAC (#BIT-191)", async () => {
        hostAState.remoteProjects = [{ id: "t3-proj-umb", title: "BitigUmb", workspaceRoot: "~/www/bitig-umb" }];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) {
          throw new Error("Expected connected host A");
        }

        const viewerAuth = await createOrgMemberToken("viewer", false);
        const editorAuth = await createOrgMemberToken("editor", false);
        const outsiderAuth = await createOutsiderOwnerToken();

        // Configure custom org run levels and model mappings
        const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "fast", label: "Fast", description: "Quick isolated edits", order: 0 },
              { key: "balanced", label: "Balanced", description: "Standard feature work", order: 1 },
              { key: "deep", label: "Deep", description: "Architectural work", order: 2 },
            ],
            models: [
              {
                levelKey: "fast",
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "balanced",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "medium" }],
              },
              {
                levelKey: "deep",
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
            replacementKeys: {
              cheap: "fast",
              standard: "balanced",
              strong: "deep",
            },
          }),
        });
        expect(putLevelsRes.status).toBe(200);

        const proj = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Umbrella Web",
              key: "UMB",
              hostId: hostA.id,
              workspaceRoot: "~/www/bitig-umb",
            }),
          })
        ).json<Project>();

        const putSettingsRes = await multiRequest(`/api/projects/${proj.id}/run-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            maxParallelChildren: 2,
            serialPaths: ["packages/storage-d1/migrations/**"],
            defaultRunLevel: "balanced",
          }),
        });
        expect(putSettingsRes.status).toBe(200);

        // UMB-1: Umbrella task
        const umbrella = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Umbrella Orchestration (umbrella)",
            }),
          })
        ).json<Task>();

        // UMB-2: Ready disjoint child A (fast / gpt-6-sol / low)
        const childA = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child A (core)",
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${childA.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "fast",
            effort: "low",
            touches: ["packages/core/**"],
            parallelSafe: true,
            reason: "Core domain changes",
          }),
        });

        // UMB-3: Overlaps UMB-2 (packages/core/src/**)
        const childOverlap = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child Overlap (core/src)",
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${childOverlap.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "balanced",
            touches: ["packages/core/src/**"],
            parallelSafe: true,
            reason: "Overlaps Child A",
          }),
        });

        // UMB-4: Ready disjoint child B (deep / claude-opus-4-7 / high)
        const childB = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child B (web)",
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${childB.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "deep",
            effort: "high",
            touches: ["apps/web/**"],
            parallelSafe: true,
            reason: "Web UI changes",
          }),
        });

        // UMB-5: Disjoint child C — hits cap (maxParallelChildren = 2)
        const childCap = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child Cap (mcp-tools)",
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${childCap.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "balanced",
            touches: ["packages/mcp-tools/**"],
            parallelSafe: true,
            reason: "MCP tools",
          }),
        });

        // UMB-6: Blocked by UMB-2
        const childBlocked = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child Blocked (cli)",
              parentId: umbrella.id,
              dependsOn: [childA.id],
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${childBlocked.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "fast",
            touches: ["apps/cli/**"],
            parallelSafe: true,
            reason: "CLI changes",
          }),
        });

        // 1. RBAC: viewer can GET /:id/children (200), gets 403 on POST start-ready and stop; outsider gets 404
        const viewerGetRes = await multiRequest(`/api/tasks/${umbrella.id}/children`, {
          headers: { Authorization: viewerAuth },
        });
        expect(viewerGetRes.status).toBe(200);
        const preLaunchStatus = await viewerGetRes.json<UmbrellaChildrenStatusResponse>();
        expect(preLaunchStatus.launchReadiness.ready).toBe(false);
        expect(preLaunchStatus.maxParallelChildren).toBe(2);
        expect(preLaunchStatus.progress).toEqual({
          total: 5,
          running: 0,
          merged: 0,
          done: 0,
          needsHuman: 0,
          blocked: 1,
          pendingApproval: 0,
          inProgress: 0,
        });
        expect(preLaunchStatus.readyBatch.map((b) => b.code)).toEqual(["UMB-2", "UMB-4"]);
        expect(preLaunchStatus.children.find((c) => c.taskId === childA.id)).toMatchObject({
          code: "UMB-2",
          levelKey: "fast",
          levelLabel: "Fast",
          model: "gpt-6-sol",
          effort: "low",
          inReadyBatch: true,
        });
        expect(preLaunchStatus.children.find((c) => c.taskId === childOverlap.id)?.waitingReason).toMatchObject({
          reason: "overlaps_picked",
          blockingTaskCode: "UMB-2",
          overlappingPath: "packages/core/src/**",
        });
        expect(preLaunchStatus.children.find((c) => c.taskId === childCap.id)?.waitingReason).toMatchObject({
          reason: "cap_reached",
        });
        expect(preLaunchStatus.children.find((c) => c.taskId === childBlocked.id)?.waitingReason).toMatchObject({
          reason: "blocked",
          blockingTaskCode: "UMB-2",
        });

        expect(
          (
            await multiRequest(`/api/tasks/${umbrella.id}/children/start-ready`, {
              method: "POST",
              headers: { Authorization: viewerAuth, "Content-Type": "application/json" },
              body: JSON.stringify({}),
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await multiRequest(`/api/tasks/${umbrella.id}/children/stop`, {
              method: "POST",
              headers: { Authorization: viewerAuth },
            })
          ).status,
        ).toBe(403);

        for (const reqInit of [
          { path: `/api/tasks/${umbrella.id}/children`, method: "GET" },
          { path: `/api/tasks/${umbrella.id}/children/start-ready`, method: "POST" },
          { path: `/api/tasks/${umbrella.id}/children/stop`, method: "POST" },
        ]) {
          expect(
            (
              await multiRequest(reqInit.path, {
                method: reqInit.method,
                headers: {
                  Authorization: outsiderAuth,
                  "X-Bitig-Org": DEFAULT_ORGANISATION_ID,
                },
              })
            ).status,
          ).toBe(404);
        }

        // 2. Start umbrella in worktree mode and report clean git metadata so launchReadiness.ready becomes true
        hostAState.launchThreadIds = ["thread-umb-1"];
        const startUmbRes = await multiRequest(`/api/tasks/${umbrella.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(startUmbRes.status).toBe(201);
        const startedUmb = await startUmbRes.json<{ run: AgentRun }>();
        const reportUmbMeta = await multiMcpCall("report_t3_git_metadata", {
          taskId: "UMB-1",
          runId: startedUmb.run.id,
          threadId: "thread-umb-1",
          metadata: {
            branch: "bitig/UMB-1",
            headSha: "1111111111111111111111111111111111111111",
            worktreePath: "/tmp/worktrees/umb-1",
            dirty: false,
          },
        });
        expect(reportUmbMeta.isError).toBeFalsy();

        const readyPreviewRes = await multiRequest(`/api/tasks/${umbrella.id}/children`);
        expect(readyPreviewRes.status).toBe(200);
        const readyPreview = await readyPreviewRes.json<UmbrellaChildrenStatusResponse>();
        expect(readyPreview.launchReadiness.ready).toBe(true);
        expect(readyPreview.readyBatch.map((b) => b.code)).toEqual(["UMB-2", "UMB-4"]);

        // 3. POST /:id/children/start-ready launches the exact previewed batch (UMB-2 and UMB-4)
        hostAState.launchThreadIds = ["thread-umb-2", "thread-umb-4"];
        const startBatchRes = await multiRequest(`/api/tasks/${umbrella.id}/children/start-ready`, {
          method: "POST",
          headers: { Authorization: editorAuth, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(startBatchRes.status).toBe(201);
        const startBatchBody = await startBatchRes.json<{
          started: { code: string; threadId: string }[];
          skipped: { code: string; reason: string }[];
        }>();
        expect(startBatchBody.started.map((s) => ({ code: s.code, threadId: s.threadId }))).toEqual([
          { code: "UMB-2", threadId: "thread-umb-2" },
          { code: "UMB-4", threadId: "thread-umb-4" },
        ]);

        // Report git metadata for UMB-2 and verify branch, diffStat, merged=false, and live umbrellaChildren
        const childARun = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).getAgentRunByTaskId(childA.id);
        if (!childARun) {
          throw new Error("Expected AgentRun for UMB-2");
        }
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "UMB-2",
          runId: childARun.id,
          threadId: "thread-umb-2",
          metadata: {
            branch: "bitig/UMB-2",
            headSha: "2222222222222222222222222222222222222222",
            diffStat: { filesChanged: 3, insertions: 42, deletions: 5 },
          },
        });

        const runningStatusRes = await multiRequest(`/api/tasks/${umbrella.id}/children`);
        expect(runningStatusRes.status).toBe(200);
        const runningStatus = await runningStatusRes.json<UmbrellaChildrenStatusResponse>();
        expect(runningStatus.progress).toEqual({
          total: 5,
          running: 2,
          merged: 0,
          done: 0,
          needsHuman: 0,
          blocked: 1,
          pendingApproval: 0,
          inProgress: 2,
        });
        expect(runningStatus.children.find((c) => c.taskId === childA.id)).toMatchObject({
          code: "UMB-2",
          isRunning: true,
          childState: "running",
          branch: "bitig/UMB-2",
          headSha: "2222222222222222222222222222222222222222",
          diffStat: { filesChanged: 3, insertions: 42, deletions: 5 },
          merged: false,
        });

        // GET /api/t3/runs exposes umbrellaChildren for board/list progress badges
        hostAState.threadList = [
          { id: "thread-umb-1", status: "idle", pendingRequestCount: 0 },
          { id: "thread-umb-2", status: "running", pendingRequestCount: 0 },
          { id: "thread-umb-4", status: "running", pendingRequestCount: 0 },
        ];
        const liveRunsRes = await multiRequest("/api/t3/runs");
        expect(liveRunsRes.status).toBe(200);
        const liveRunsBody = await liveRunsRes.json<T3RunsLiveResponse>();
        expect(
          liveRunsBody.umbrellaChildren
            ?.filter((c) => c.parentTaskId === umbrella.id)
            .map((c) => ({ childTaskId: c.childTaskId, state: c.state })),
        ).toEqual([
          { childTaskId: childA.id, state: "running" },
          { childTaskId: childB.id, state: "running" },
        ]);

        // 4. Stop one child (UMB-2), then stop all remaining running children (UMB-4) via POST /:id/children/stop
        const stopOneRes = await multiRequest(`/api/tasks/${childA.id}/t3-run/stop`, {
          method: "POST",
          headers: { Authorization: editorAuth },
        });
        expect(stopOneRes.status).toBe(200);

        const stopAllRes = await multiRequest(`/api/tasks/${umbrella.id}/children/stop`, {
          method: "POST",
          headers: { Authorization: editorAuth },
        });
        expect(stopAllRes.status).toBe(200);
        const stopAllBody = await stopAllRes.json<StopUmbrellaChildrenResponse>();
        expect(stopAllBody.stoppedTaskIds).toEqual([childB.id]);
      });

      it("runs an umbrella with four children (two independent, one overlapping, one dependent) in parallel on different levels, resumes once with both results, records merges, then runs the rest one at a time (#BIT-192)", async () => {
        hostAState.remoteProjects = [{ id: "t3-proj-e2e", title: "BitigE2E", workspaceRoot: "~/www/bitig-e2e" }];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) {
          throw new Error("Expected connected host A");
        }

        // Configure default run levels (cheap, standard, strong) mapped to distinct models/efforts on Host A
        const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "cheap", label: "Cheap", description: "Fast isolated tasks", order: 0 },
              { key: "standard", label: "Standard", description: "Scoped feature work", order: 1 },
              { key: "strong", label: "Strong", description: "Complex architectural changes", order: 2 },
            ],
            models: [
              {
                levelKey: "cheap",
                hostId: hostA.id,
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "standard",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "medium" }],
              },
              {
                levelKey: "strong",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
          }),
        });
        expect(putLevelsRes.status).toBe(200);

        const proj = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "E2E Umbrella",
              key: "E2E",
              hostId: hostA.id,
              workspaceRoot: "~/www/bitig-e2e",
            }),
          })
        ).json<Project>();

        await multiRequest(`/api/projects/${proj.id}/run-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            maxParallelChildren: 3,
            serialPaths: ["packages/storage-d1/migrations/**"],
            defaultRunLevel: "standard",
          }),
        });

        // E2E-1: Umbrella task
        const umbrella = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Orchestrate 4-child delivery (umbrella)",
              order: 1,
            }),
          })
        ).json<Task>();

        // E2E-2: Child 1 (independent, cheap level, touches packages/core/src/**)
        const child1 = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child 1: Core schema helpers",
              order: 10,
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${child1.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "cheap",
            effort: "low",
            touches: ["packages/core/src/**"],
            parallelSafe: true,
            reason: "Isolated core helper",
          }),
        });

        // E2E-3: Child 2 (independent, strong level, touches apps/web/src/**)
        const child2 = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child 2: Dashboard orchestration card",
              order: 20,
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${child2.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "strong",
            effort: "high",
            touches: ["apps/web/src/**"],
            parallelSafe: true,
            reason: "Complex UI orchestration state",
          }),
        });

        // E2E-4: Child 3 (overlaps Child 1 on packages/core/**, standard level)
        const child3 = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child 3: Core storage contract updates",
              order: 30,
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${child3.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "standard",
            effort: "medium",
            touches: ["packages/core/**"],
            parallelSafe: true,
            reason: "Overlaps packages/core/src/** with Child 1",
          }),
        });

        // E2E-5: Child 4 (dependent on Child 3, cheap level, touches apps/worker/src/**)
        const child4 = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Child 4: Worker route wiring",
              order: 40,
              parentId: umbrella.id,
              dependsOn: [child3.id],
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${child4.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "cheap",
            effort: "low",
            touches: ["apps/worker/src/**"],
            parallelSafe: true,
            reason: "Depends on Child 3 contract updates",
          }),
        });

        // 1. Launch the umbrella in worktree mode and report clean git metadata on branch bitig/E2E-1
        hostAState.launchThreadIds = ["thread-e2e-umb"];
        const startUmbRes = await multiRequest(`/api/tasks/${umbrella.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(startUmbRes.status).toBe(201);
        const umbRun = (await startUmbRes.json<{ run: AgentRun }>()).run;

        expect(
          (
            await multiMcpCall("report_t3_git_metadata", {
              taskId: "E2E-1",
              runId: umbRun.id,
              threadId: "thread-e2e-umb",
              metadata: {
                branch: "bitig/E2E-1",
                headSha: "1000000000000000000000000000000000000001",
                worktreePath: "/tmp/worktrees/e2e-1",
                dirty: false,
              },
            })
          ).isError,
        ).toBeFalsy();

        // 2. Batch 1: start_ready_children launches E2E-2 (cheap) and E2E-3 (strong) in parallel,
        // skipping E2E-4 (overlaps_picked with E2E-2) and E2E-5 (blocked by E2E-4)
        hostAState.toolCalls.length = 0;
        hostAState.launchThreadIds = ["thread-e2e-2", "thread-e2e-3"];
        const batch1Res = await multiMcpCall("start_ready_children", {
          parentTaskId: "E2E-1",
        });
        expect(batch1Res.isError).toBeFalsy();
        const batch1Body = JSON.parse(batch1Res.text) as {
          started: { code: string; threadId: string; level: string; model: string }[];
          skipped: { code: string; reason: string; blockingTaskCode?: string }[];
        };
        expect(batch1Body.started).toEqual([
          expect.objectContaining({
            code: "E2E-2",
            threadId: "thread-e2e-2",
            level: "cheap",
            model: "gpt-6-sol",
          }),
          expect.objectContaining({
            code: "E2E-3",
            threadId: "thread-e2e-3",
            level: "strong",
            model: "claude-opus-4-7",
          }),
        ]);
        expect(batch1Body.skipped).toEqual([
          expect.objectContaining({
            code: "E2E-4",
            reason: "overlaps_picked",
            blockingTaskCode: "E2E-2",
          }),
          expect.objectContaining({
            code: "E2E-5",
            reason: "blocked",
            blockingTaskCode: "E2E-4",
          }),
        ]);

        // Verify the two T3 launches used their respective models, effort options, and baseRef = umbrella integration branch
        const batch1Launches = hostAState.toolCalls.filter((c) => c.name === "t3_thread_launch");
        expect(batch1Launches).toHaveLength(2);
        expect(batch1Launches[0]?.arguments).toMatchObject({
          clientRequestId: "E2E-2",
          workspaceStrategy: { type: "worktree", baseRef: "bitig/E2E-1" },
          modelSelection: {
            instanceId: "prov-codex",
            model: "gpt-6-sol",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        });
        expect(batch1Launches[1]?.arguments).toMatchObject({
          clientRequestId: "E2E-3",
          workspaceStrategy: { type: "worktree", baseRef: "bitig/E2E-1" },
          modelSelection: {
            instanceId: "prov-claude",
            model: "claude-opus-4-7",
            options: [{ id: "effort", value: "high" }],
          },
        });

        const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
        expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");

        // 3. E2E-2 finishes first: reports git metadata, posts comment, and completes task.
        // Umbrella must stay in waiting_subagent without any t3_thread_send yet.
        const child1Run = await store.getAgentRunByTaskId(child1.id);
        const child2Run = await store.getAgentRunByTaskId(child2.id);
        if (!child1Run || !child2Run) {
          throw new Error("Expected AgentRuns for E2E-2 and E2E-3");
        }
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "E2E-2",
          runId: child1Run.id,
          threadId: "thread-e2e-2",
          metadata: {
            branch: "bitig/E2E-2",
            headSha: "2000000000000000000000000000000000000002",
            changedPaths: ["packages/core/src/helpers.ts"],
            diffStat: { filesChanged: 1, insertions: 25, deletions: 0 },
          },
        });
        await multiMcpCall("add_comment", {
          taskId: "E2E-2",
          body: "Added core schema helpers.",
          author: "codex",
        });
        expect((await multiMcpCall("complete_task", { id: "E2E-2" })).isError).toBeFalsy();

        expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");
        expect(hostAState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(0);

        // 4. E2E-3 finishes second: reports git metadata, posts comment, and completes task.
        // Umbrella resumes ONCE with a single batch message containing both E2E-2 and E2E-3 in order.
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "E2E-3",
          runId: child2Run.id,
          threadId: "thread-e2e-3",
          metadata: {
            branch: "bitig/E2E-3",
            headSha: "3000000000000000000000000000000000000003",
            changedPaths: ["apps/web/src/Card.tsx"],
            diffStat: { filesChanged: 1, insertions: 60, deletions: 4 },
          },
        });
        await multiMcpCall("add_comment", {
          taskId: "E2E-3",
          body: "Built dashboard orchestration card.",
          author: "claude",
        });
        expect((await multiMcpCall("complete_task", { id: "E2E-3" })).isError).toBeFalsy();

        expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("working");
        const sendCallsAfterBatch1 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
        expect(sendCallsAfterBatch1).toHaveLength(1);
        const batch1ResumePrompt = String(sendCallsAfterBatch1[0]?.arguments.message);
        expect(batch1ResumePrompt).toContain(
          "All 2 child tasks in the batch you started from E2E-1 have ended: E2E-2 (done), E2E-3 (done).",
        );
        expect(batch1ResumePrompt.indexOf("E2E-2")).toBeLessThan(batch1ResumePrompt.indexOf("E2E-3"));
        expect(batch1ResumePrompt).toContain("bitig/E2E-2");
        expect(batch1ResumePrompt).toContain("bitig/E2E-3");
        expect(batch1ResumePrompt).toContain("Added core schema helpers.");
        expect(batch1ResumePrompt).toContain("Built dashboard orchestration card.");

        // 5. Umbrella records merges for E2E-2 and E2E-3 and updates its clean git metadata
        expect(
          (
            await multiMcpCall("report_child_merge", {
              parentTaskId: "E2E-1",
              childTaskId: "E2E-2",
              mergedSha: "1000000000000000000000000000000000000012",
            })
          ).isError,
        ).toBeFalsy();
        expect(
          (
            await multiMcpCall("report_child_merge", {
              parentTaskId: "E2E-1",
              childTaskId: "E2E-3",
              mergedSha: "1000000000000000000000000000000000000023",
            })
          ).isError,
        ).toBeFalsy();
        expect(
          (
            await multiMcpCall("report_t3_git_metadata", {
              taskId: "E2E-1",
              runId: umbRun.id,
              threadId: "thread-e2e-umb",
              metadata: {
                branch: "bitig/E2E-1",
                headSha: "1000000000000000000000000000000000000023",
                worktreePath: "/tmp/worktrees/e2e-1",
                dirty: false,
              },
            })
          ).isError,
        ).toBeFalsy();

        const afterMerge1Status = await (
          await multiRequest(`/api/tasks/${umbrella.id}/children`)
        ).json<UmbrellaChildrenStatusResponse>();
        expect(afterMerge1Status.progress).toEqual({
          total: 4,
          running: 0,
          merged: 2,
          done: 2,
          needsHuman: 0,
          blocked: 1,
          pendingApproval: 0,
          inProgress: 0,
        });

        // 6. Batch 2: start_ready_children starts E2E-4 alone (now that E2E-2 is finished & merged),
        // while E2E-5 is still skipped as blocked by E2E-4
        hostAState.launchThreadIds = ["thread-e2e-4"];
        const batch2Res = await multiMcpCall("start_ready_children", {
          parentTaskId: "E2E-1",
        });
        expect(batch2Res.isError).toBeFalsy();
        const batch2Body = JSON.parse(batch2Res.text) as {
          started: { code: string; threadId: string; level: string; model: string }[];
          skipped: { code: string; reason: string; blockingTaskCode?: string }[];
        };
        expect(batch2Body.started).toEqual([
          expect.objectContaining({
            code: "E2E-4",
            threadId: "thread-e2e-4",
            level: "standard",
            model: "claude-opus-4-7",
          }),
        ]);
        expect(batch2Body.skipped).toEqual([
          expect.objectContaining({
            code: "E2E-5",
            reason: "blocked",
            blockingTaskCode: "E2E-4",
          }),
        ]);

        // Complete E2E-4 -> resumes umbrella once with E2E-4's result, then record merge
        const child3Run = await store.getAgentRunByTaskId(child3.id);
        if (!child3Run) {
          throw new Error("Expected AgentRun for E2E-4");
        }
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "E2E-4",
          runId: child3Run.id,
          threadId: "thread-e2e-4",
          metadata: {
            branch: "bitig/E2E-4",
            headSha: "4000000000000000000000000000000000000004",
            changedPaths: ["packages/core/src/contract.ts"],
            diffStat: { filesChanged: 1, insertions: 30, deletions: 2 },
          },
        });
        await multiMcpCall("add_comment", {
          taskId: "E2E-4",
          body: "Updated core storage contract.",
          author: "claude",
        });
        expect((await multiMcpCall("complete_task", { id: "E2E-4" })).isError).toBeFalsy();

        const sendCallsAfterBatch2 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
        expect(sendCallsAfterBatch2).toHaveLength(2);
        const batch2ResumePrompt = String(sendCallsAfterBatch2[1]?.arguments.message);
        expect(batch2ResumePrompt).toContain("Child task E2E-4 that you started from E2E-1 is done.");
        expect(batch2ResumePrompt).toContain("bitig/E2E-4");
        expect(batch2ResumePrompt).not.toContain("bitig/E2E-2");

        expect(
          (
            await multiMcpCall("report_child_merge", {
              parentTaskId: "E2E-1",
              childTaskId: "E2E-4",
              mergedSha: "1000000000000000000000000000000000000034",
            })
          ).isError,
        ).toBeFalsy();
        expect(
          (
            await multiMcpCall("report_t3_git_metadata", {
              taskId: "E2E-1",
              runId: umbRun.id,
              threadId: "thread-e2e-umb",
              metadata: {
                branch: "bitig/E2E-1",
                headSha: "1000000000000000000000000000000000000034",
                worktreePath: "/tmp/worktrees/e2e-1",
                dirty: false,
              },
            })
          ).isError,
        ).toBeFalsy();

        // 7. Batch 3: start_ready_children starts E2E-5 (now unblocked by E2E-4), completes it, resumes umbrella, and records merge
        hostAState.launchThreadIds = ["thread-e2e-5"];
        const batch3Res = await multiMcpCall("start_ready_children", {
          parentTaskId: "E2E-1",
        });
        expect(batch3Res.isError).toBeFalsy();
        const batch3Body = JSON.parse(batch3Res.text) as {
          started: { code: string; threadId: string; level: string; model: string }[];
          skipped: unknown[];
        };
        expect(batch3Body.started).toEqual([
          expect.objectContaining({
            code: "E2E-5",
            threadId: "thread-e2e-5",
            level: "cheap",
            model: "gpt-6-sol",
          }),
        ]);
        expect(batch3Body.skipped).toEqual([]);

        const child4Run = await store.getAgentRunByTaskId(child4.id);
        if (!child4Run) {
          throw new Error("Expected AgentRun for E2E-5");
        }
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "E2E-5",
          runId: child4Run.id,
          threadId: "thread-e2e-5",
          metadata: {
            branch: "bitig/E2E-5",
            headSha: "5000000000000000000000000000000000000005",
            changedPaths: ["apps/worker/src/index.ts"],
            diffStat: { filesChanged: 1, insertions: 18, deletions: 1 },
          },
        });
        await multiMcpCall("add_comment", {
          taskId: "E2E-5",
          body: "Wired worker routes.",
          author: "codex",
        });
        expect((await multiMcpCall("complete_task", { id: "E2E-5" })).isError).toBeFalsy();

        const sendCallsAfterBatch3 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
        expect(sendCallsAfterBatch3).toHaveLength(3);
        const batch3ResumePrompt = String(sendCallsAfterBatch3[2]?.arguments.message);
        expect(batch3ResumePrompt).toContain("Child task E2E-5 that you started from E2E-1 is done.");
        expect(batch3ResumePrompt).toContain("bitig/E2E-5");
        expect(batch3ResumePrompt).not.toContain("bitig/E2E-4");

        expect(
          (
            await multiMcpCall("report_child_merge", {
              parentTaskId: "E2E-1",
              childTaskId: "E2E-5",
              mergedSha: "1000000000000000000000000000000000000045",
            })
          ).isError,
        ).toBeFalsy();

        const finalChildrenStatus = await (
          await multiRequest(`/api/tasks/${umbrella.id}/children`)
        ).json<UmbrellaChildrenStatusResponse>();
        expect(finalChildrenStatus.progress).toEqual({
          total: 4,
          running: 0,
          merged: 4,
          done: 4,
          needsHuman: 0,
          blocked: 0,
          pendingApproval: 0,
          inProgress: 0,
        });
        expect(finalChildrenStatus.children.every((c) => c.merged && c.childState === "done")).toBe(true);
      }, 30_000);

      it("stores a router profile when approving an unprofiled task and ensures a manual profile wins over the router on approval and re-suggestion (#BIT-192)", async () => {
        const ROUTER_BASE =
          "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
        let routerHitCount = 0;

        hostAState.remoteProjects = [{ id: "t3-proj-rtr", title: "RouterSpec", workspaceRoot: "~/www/rtr" }];
        const fetchA = createMockT3Fetch(hostAState);
        multiApp = createApp({
          t3Fetch: async (input, init) => {
            const req = input instanceof Request ? input : new Request(input, init);
            const url = new URL(req.url);
            if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
            if (req.url.startsWith(ROUTER_BASE)) {
              routerHitCount += 1;
              return new Response(
                JSON.stringify({
                  success: true,
                  result: {
                    response: {
                      level: "cheap",
                      effort: "low",
                      touches: ["docs/**"],
                      parallelSafe: true,
                      reason: "Router classified task as cheap docs update",
                      confidence: 0.93,
                    },
                  },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              );
            }
            return new Response("Unknown origin", { status: 404 });
          },
        });

        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) {
          throw new Error("Expected connected host A");
        }

        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            levels: [
              { key: "cheap", label: "Cheap", description: "Docs and copy", order: 0 },
              { key: "standard", label: "Standard", description: "Feature work", order: 1 },
              { key: "strong", label: "Strong", description: "Architecture", order: 2 },
            ],
            models: [
              {
                levelKey: "cheap",
                hostId: hostA.id,
                providerInstanceId: "prov-codex",
                model: "gpt-6-sol",
                options: [{ id: "reasoningEffort", value: "low" }],
              },
              {
                levelKey: "strong",
                hostId: hostA.id,
                providerInstanceId: "prov-claude",
                model: "claude-opus-4-7",
                options: [{ id: "effort", value: "high" }],
              },
            ],
          }),
        });

        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseUrl: ROUTER_BASE,
            model: "@cf/cloudflare/clef",
            apiToken: "cf-router-token-spec",
            apiStyle: "cloudflare-run",
            enabled: true,
          }),
        });

        const proj = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Router Precedence",
              key: "RPR",
              hostId: hostA.id,
              workspaceRoot: "~/www/rtr",
            }),
          })
        ).json<Project>();

        // Case A: Approving an unprofiled task calls the router and stores source: "router",
        // then setting a manual profile overrides the router profile and wins on launch & re-suggestion.
        const taskA = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Update docs page",
              pendingApproval: true,
            }),
          })
        ).json<Task>();

        const approveARes = await multiRequest(`/api/tasks/${taskA.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingApproval: null }),
        });
        expect(approveARes.status).toBe(200);
        expect(routerHitCount).toBe(1);

        const routerProfileRes = await (
          await multiRequest(`/api/tasks/${taskA.id}/run-profile`)
        ).json<{
          profile: { level: string; source: string; touches: string[]; confidence: number };
          resolved: { levelKey: string; profileSource: string; selection: { model: string } };
        }>();
        expect(routerProfileRes.profile).toMatchObject({
          level: "cheap",
          touches: ["docs/**"],
          source: "router",
          confidence: 0.93,
        });
        expect(routerProfileRes.resolved).toMatchObject({
          levelKey: "cheap",
          profileSource: "router",
          selection: { model: "gpt-6-sol" },
        });

        // Human overrides with a manual profile -> manual profile wins over router
        const manualOverrideRes = await multiRequest(`/api/tasks/${taskA.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "strong",
            effort: "high",
            touches: ["apps/worker/**"],
            parallelSafe: false,
            reason: "Human escalated to strong",
          }),
        });
        expect(manualOverrideRes.status).toBe(200);
        expect(await manualOverrideRes.json()).toMatchObject({
          profile: {
            level: "strong",
            effort: "high",
            touches: ["apps/worker/**"],
            parallelSafe: false,
            source: "manual",
          },
          resolved: {
            levelKey: "strong",
            profileSource: "manual",
            selection: {
              providerInstanceId: "prov-claude",
              model: "claude-opus-4-7",
              options: [{ id: "effort", value: "high" }],
            },
          },
        });

        // Case B: A task that already has a manual profile before approval is never overwritten when approved
        const taskB = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Pre-profiled manual task",
              pendingApproval: true,
            }),
          })
        ).json<Task>();
        await multiRequest(`/api/tasks/${taskB.id}/run-profile`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            level: "strong",
            touches: ["packages/core/**"],
            parallelSafe: true,
            reason: "Manual choice before approval",
          }),
        });

        const approveBRes = await multiRequest(`/api/tasks/${taskB.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingApproval: null }),
        });
        expect(approveBRes.status).toBe(200);
        expect(routerHitCount).toBe(1); // Router was not even called because manual profile already existed

        const taskBProfile = await (
          await multiRequest(`/api/tasks/${taskB.id}/run-profile`)
        ).json<{ profile: { level: string; source: string; reason: string } }>();
        expect(taskBProfile.profile).toMatchObject({
          level: "strong",
          source: "manual",
          reason: "Manual choice before approval",
        });
      });

      it("enforces explicit containment vs mentions/dependencies, excludes archived children from launches, and blocks active-delegation reparent/delete (#BIT-195)", async () => {
        hostAState.remoteProjects = [{ id: "t3-proj-exp", title: "ExplicitSpec", workspaceRoot: "~/www/explicit" }];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) throw new Error("Expected Host A");

        const proj = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Explicit Project",
              key: "EXP",
              hostId: hostA.id,
              workspaceRoot: "~/www/explicit",
            }),
          })
        ).json<Project>();

        const umbrella = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Umbrella parent",
              description: "References #EXP-3 and #EXP-4 as context",
            }),
          })
        ).json<Task>();

        const childExplicit = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Explicit child",
              parentId: umbrella.id,
            }),
          })
        ).json<Task>();

        // EXP-3: Mentioned only (no parentId)
        const mentionOnly = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: proj.id, title: "Mentioned only" }),
          })
        ).json<Task>();

        // EXP-4: Reverse dependsOn umbrella (no parentId)
        const depOnly = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Depends on umbrella only",
              dependsOn: [umbrella.id],
            }),
          })
        ).json<Task>();

        // EXP-5: Explicit child that also depends on unfinished umbrella -> blocked in explicit mode
        const explicitAlsoDep = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Explicit child blocked by umbrella dependency",
              parentId: umbrella.id,
              dependsOn: [umbrella.id],
            }),
          })
        ).json<Task>();

        // EXP-6: Explicit child archived -> preserved in containment but excluded from launches
        const archivedChild = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Archived child",
              parentId: umbrella.id,
              status: "archived",
            }),
          })
        ).json<Task>();

        const childrenRes = await multiRequest(`/api/tasks/${umbrella.id}/children`);
        expect(childrenRes.status).toBe(200);
        const childrenBody = await childrenRes.json<UmbrellaChildrenStatusResponse>();
        expect(childrenBody.children.map((c) => c.taskId)).toEqual([
          childExplicit.id,
          explicitAlsoDep.id,
          archivedChild.id,
        ]);
        expect(childrenBody.children.some((c) => c.taskId === mentionOnly.id || c.taskId === depOnly.id)).toBe(false);
        expect(childrenBody.readyBatch.map((b) => b.taskId)).toEqual([childExplicit.id]);
        expect(childrenBody.children.find((c) => c.taskId === explicitAlsoDep.id)?.waitingReason).toMatchObject({
          reason: "blocked",
          blockingTaskId: umbrella.id,
        });

        // Start umbrella and report clean git metadata
        hostAState.launchThreadIds = ["thread-exp-umb"];
        const startUmb = await (
          await multiRequest(`/api/tasks/${umbrella.id}/t3-run`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceStrategy: "worktree" }),
          })
        ).json<{ run: AgentRun }>();
        await multiMcpCall("report_t3_git_metadata", {
          taskId: "EXP-1",
          runId: startUmb.run.id,
          threadId: "thread-exp-umb",
          metadata: {
            branch: "bitig/EXP-1",
            headSha: "1000000000000000000000000000000000000001",
            worktreePath: "/tmp/worktrees/exp-1",
            dirty: false,
          },
        });

        // Reject starting non-child, archived child, and umbrella-dependent child via start_t3_thread
        const launchNonChild = await multiMcpCall("start_t3_thread", {
          taskId: mentionOnly.id,
          parentTaskId: "EXP-1",
        });
        expect(launchNonChild.isError).toBe(true);
        expect(launchNonChild.text).toContain("must have parentId set to umbrella task EXP-1");

        const launchDepOnly = await multiMcpCall("start_t3_thread", {
          taskId: depOnly.id,
          parentTaskId: "EXP-1",
        });
        expect(launchDepOnly.isError).toBe(true);
        expect(launchDepOnly.text).toContain("must have parentId set to umbrella task EXP-1");

        const launchArchived = await multiMcpCall("start_t3_thread", {
          taskId: archivedChild.id,
          parentTaskId: "EXP-1",
        });
        expect(launchArchived.isError).toBe(true);
        expect(launchArchived.text).toMatch(/archived/i);

        const launchBlockedChild = await multiMcpCall("start_t3_thread", {
          taskId: explicitAlsoDep.id,
          parentTaskId: "EXP-1",
        });
        expect(launchBlockedChild.isError).toBe(true);
        expect(launchBlockedChild.text).toContain("EXP-1");

        // Start explicit child and verify active-delegation guards prevent reparenting or deleting
        hostAState.launchThreadIds = ["thread-exp-child"];
        const startChild = await multiMcpCall("start_t3_thread", {
          taskId: childExplicit.id,
          parentTaskId: "EXP-1",
        });
        expect(startChild.isError).toBeFalsy();

        const reparentWhileActive = await multiRequest(`/api/tasks/${childExplicit.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ parentId: null }),
        });
        expect(reparentWhileActive.status).toBe(400);

        const deleteChildWhileActive = await multiRequest(`/api/tasks/${childExplicit.id}`, {
          method: "DELETE",
        });
        expect(deleteChildWhileActive.status).toBe(400);

        const deleteUmbrellaWhileActive = await multiRequest(`/api/tasks/${umbrella.id}`, {
          method: "DELETE",
        });
        expect(deleteUmbrellaWhileActive.status).toBe(400);

        // Stop active child run -> now detaching & deleting succeed cleanly
        expect((await multiRequest(`/api/tasks/${childExplicit.id}/t3-run/stop`, { method: "POST" })).status).toBe(200);
        const detachAfterStop = await multiRequest(`/api/tasks/${childExplicit.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ parentId: null }),
        });
        expect(detachAfterStop.status).toBe(200);
        expect((await detachAfterStop.json<Task>()).parentId).toBeUndefined();
      });

      it("supports HIERARCHY_MODE=legacy rollback and keeps active legacy umbrella runs working after flipping to explicit (#BIT-195)", async () => {
        hostAState.remoteProjects = [{ id: "t3-proj-leg", title: "LegacySpec", workspaceRoot: "~/www/legacy" }];
        await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
        const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
        const hostA = hosts[0];
        if (!hostA) throw new Error("Expected Host A");

        const legacyEnv = { ...env, HIERARCHY_MODE: "legacy" };
        function legacyRequest(path: string, init?: RequestInit): Promise<Response> {
          const headers = new Headers(init?.headers);
          if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
          if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", testClientIp);
          return Promise.resolve(multiApp.request(`${BASE_URL}${path}`, { ...init, headers }, legacyEnv));
        }

        const healthLegacy = await (await legacyRequest("/health")).json<{ hierarchyMode: string }>();
        expect(healthLegacy.hierarchyMode).toBe("legacy");

        const proj = await (
          await legacyRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Legacy Project",
              key: "LEG",
              hostId: hostA.id,
              workspaceRoot: "~/www/legacy",
            }),
          })
        ).json<Project>();

        const umbrella = await (
          await legacyRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: proj.id, title: "Legacy umbrella" }),
          })
        ).json<Task>();

        // Inferred legacy child via reverse dependsOn only (no parentId)
        const legacyChild = await (
          await legacyRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: proj.id,
              title: "Legacy child",
              dependsOn: [umbrella.id],
            }),
          })
        ).json<Task>();

        hostAState.launchThreadIds = ["thread-leg-umb", "thread-leg-child"];
        const startUmbRes = await legacyRequest(`/api/tasks/${umbrella.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        });
        expect(startUmbRes.status).toBe(201);
        const umbRun = (await startUmbRes.json<{ run: AgentRun }>()).run;
        expect(umbRun.hierarchyMode).toBe("legacy");

        const mcpLegacyCall = async (name: string, args: Record<string, unknown>) => {
          const res = await legacyRequest("/mcp", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
          });
          const raw = await res.text();
          const dataLine = raw.split("\n").find((l) => l.startsWith("data: "));
          return JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
            result?: { isError?: boolean; content?: { text?: string }[] };
          };
        };

        await mcpLegacyCall("report_t3_git_metadata", {
          taskId: "LEG-1",
          runId: umbRun.id,
          threadId: "thread-leg-umb",
          metadata: {
            branch: "bitig/LEG-1",
            headSha: "1000000000000000000000000000000000000001",
            worktreePath: "/tmp/worktrees/leg-1",
            dirty: false,
          },
        });

        // Start ready children in legacy mode -> succeeds despite dependsOn: [umbrella.id] and no parentId
        const batchRes = await mcpLegacyCall("start_ready_children", { parentTaskId: "LEG-1" });
        expect(batchRes.result?.isError).toBeFalsy();
        const batchBody = JSON.parse(batchRes.result?.content?.[0]?.text ?? "{}") as {
          started: { taskId: string }[];
        };
        expect(batchBody.started.map((s) => s.taskId)).toEqual([legacyChild.id]);

        // Now flip back to explicit mode (multiRequest uses default env HIERARCHY_MODE="explicit").
        // The active legacy umbrella still completes its handback cleanly!
        const childrenStatusAfterFlip = await (
          await multiRequest(`/api/tasks/${umbrella.id}/children`)
        ).json<UmbrellaChildrenStatusResponse>();
        expect(childrenStatusAfterFlip.children.map((c) => c.taskId)).toEqual([legacyChild.id]);

        const completeRes = await multiRequest(`/api/tasks/${legacyChild.id}/complete`, { method: "POST" });
        expect(completeRes.status).toBe(200);
        expect(hostAState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(true);
      });

      it("exposes read-only legacy hierarchy inventory and human-confirmed import with RBAC and conflict checks (#BIT-195)", async () => {
        const viewerAuth = await createOrgMemberToken("viewer", false);

        const projA = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Inventory A", key: "INVA" }),
          })
        ).json<Project>();
        const projB = await (
          await multiRequest("/api/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Inventory B", key: "INVB" }),
          })
        ).json<Project>();

        const parentA = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: projA.id,
              title: "Umbrella: Parent A",
              description: "Covers #INVA-2 and cross-project #INVB-1",
            }),
          })
        ).json<Task>();
        const cleanChild = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projA.id, title: "Clean child" }),
          })
        ).json<Task>();
        const foreignChild = await (
          await multiRequest("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: projB.id, title: "Foreign child" }),
          })
        ).json<Task>();

        const invRes = await multiRequest(`/api/tasks/hierarchy/inventory?projectId=${projA.id}`);
        expect(invRes.status).toBe(200);
        const inventory = await invRes.json<{
          hierarchyMode: string;
          totalTasks: number;
          alreadyParentedCount: number;
          candidates: {
            childTaskId: string;
            proposedParentId: string;
            provenance: string[];
            conflicts: string[];
            importable: boolean;
          }[];
        }>();
        expect(inventory.hierarchyMode).toBe("explicit");
        expect(inventory.candidates).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              childTaskId: cleanChild.id,
              proposedParentId: parentA.id,
              provenance: ["description_mention"],
              conflicts: [],
              importable: true,
            }),
          ]),
        );
        const foreignCandidate = inventory.candidates.find((c) => c.childTaskId === foreignChild.id);
        expect(foreignCandidate).toMatchObject({
          childTaskId: foreignChild.id,
          proposedParentId: parentA.id,
          importable: false,
        });
        expect(foreignCandidate?.conflicts).toContain("cross_project");

        // Inventory never auto-promotes
        const checkUnchanged = await (await multiRequest(`/api/tasks/${cleanChild.id}`)).json<Task>();
        expect(checkUnchanged.parentId).toBeUndefined();

        // RBAC: viewer cannot import
        const viewerImport = await multiRequest("/api/tasks/hierarchy/import", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: viewerAuth },
          body: JSON.stringify({ edges: [{ childTaskId: cleanChild.id, parentTaskId: parentA.id }] }),
        });
        expect(viewerImport.status).toBe(403);

        // Editor/owner imports clean + cross-project edge -> clean succeeds, cross-project rejected
        const importRes = await multiRequest("/api/tasks/hierarchy/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            edges: [
              { childTaskId: cleanChild.id, parentTaskId: parentA.id },
              { childTaskId: foreignChild.id, parentTaskId: parentA.id },
            ],
          }),
        });
        expect(importRes.status).toBe(200);
        const importBody = await importRes.json<{
          imported: { childTaskId: string; parentTaskId: string }[];
          rejected: { childTaskId: string; parentTaskId: string; reason: string }[];
        }>();
        expect(importBody.imported).toEqual([
          {
            childTaskId: cleanChild.id,
            childCode: "INVA-2",
            parentTaskId: parentA.id,
            parentCode: "INVA-1",
          },
        ]);
        expect(importBody.rejected).toHaveLength(1);
        expect(importBody.rejected[0]?.childTaskId).toBe(foreignChild.id);

        const afterImport = await (await multiRequest(`/api/tasks/${cleanChild.id}`)).json<Task>();
        expect(afterImport.parentId).toBe(parentA.id);

        // Re-importing already-parented edge is rejected safely (non-overwrite)
        const secondImport = await (
          await multiRequest("/api/tasks/hierarchy/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ edges: [{ childTaskId: cleanChild.id, parentTaskId: parentA.id }] }),
          })
        ).json<{ imported: unknown[]; rejected: { reason: string }[] }>();
        expect(secondImport.imported).toEqual([]);
        expect(secondImport.rejected).toHaveLength(1);
      });
    });
  });
});
