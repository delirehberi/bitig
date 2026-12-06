import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type AgentRunState } from "@bitig/core";
import { D1Storage, D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { runScheduledActiveRunReconciliation } from "../src/background";
import { encryptT3Token } from "../src/t3/crypto";
import { listT3RunsLive } from "../src/t3/service";
import { TEST_T3_ENCRYPTION_KEY } from "./constants";

// Mirror the worker integration schema, including the queue migration.
const STATEMENTS = [
  "DROP TABLE IF EXISTS `work_queue_items`",
  "DROP TABLE IF EXISTS `work_queues`",
  "DROP TABLE IF EXISTS `feedback_entries`",
  "DROP TABLE IF EXISTS `feedback_forms`",
  "DROP TABLE IF EXISTS `agent_run_children`",
  "DROP TABLE IF EXISTS `project_run_settings`",
  "DROP TABLE IF EXISTS `task_run_profiles`",
  "DROP TABLE IF EXISTS `org_ai_router_settings`",
  "DROP TABLE IF EXISTS `run_level_models`",
  "DROP TABLE IF EXISTS `run_levels`",
  "DROP TABLE IF EXISTS `t3_run_requests`",
  "DROP TABLE IF EXISTS `project_t3_threads`",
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
    \`started_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE UNIQUE INDEX `project_t3_threads_host_thread_idx` ON `project_t3_threads` (`host_id`, `thread_id`)",
  "CREATE INDEX `project_t3_threads_project_id_idx` ON `project_t3_threads` (`project_id`)",
  "CREATE INDEX `project_t3_threads_host_id_idx` ON `project_t3_threads` (`host_id`)",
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
  `CREATE TABLE \`work_queues\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`created_by\` text NOT NULL,
    \`prompt\` text NOT NULL,
    \`state\` text DEFAULT 'planning' NOT NULL,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  "CREATE INDEX `work_queues_org_state_idx` ON `work_queues` (`org_id`, `state`)",
  `CREATE TABLE \`work_queue_items\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`queue_id\` text NOT NULL,
    \`task_id\` text NOT NULL,
    \`position\` integer NOT NULL,
    \`lane\` text NOT NULL,
    \`state\` text DEFAULT 'waiting' NOT NULL,
    \`waiting_reason\` text,
    \`resolved_selection\` text,
    \`umbrella_task_id\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`queue_id\`) REFERENCES \`work_queues\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE UNIQUE INDEX `work_queue_items_queue_position_idx` ON `work_queue_items` (`queue_id`, `position`)",
  "CREATE INDEX `work_queue_items_task_id_idx` ON `work_queue_items` (`task_id`)",
  "CREATE UNIQUE INDEX `work_queue_items_one_active_per_task_idx` ON `work_queue_items` (`task_id`) WHERE `state` IN ('waiting', 'ready', 'running', 'merged')",
];

const TEST_TOKEN = "reconcile-test-token";
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.now();
const ORG_QUEUED = "01a10000-0000-7000-8000-0000000000a1";
const ORG_IDLE = "01a10000-0000-7000-8000-0000000000a2";
const ORG_FAILING = "01a10000-0000-7000-8000-0000000000a3";
const SESSION_HEADER = "reconcile-session";

interface OrgSeed {
  readonly orgId: string;
  readonly key: string;
  readonly hostId: string;
  readonly runState: AgentRunState;
  readonly runUpdatedAt: number;
  readonly withWorkQueue?: boolean;
}

/** Creates an organisation with a connected T3 host, one project, one task and one agent run. */
async function seedOrg(seed: OrgSeed): Promise<void> {
  if (seed.orgId !== DEFAULT_ORGANISATION_ID) {
    await env.DB.prepare("INSERT OR IGNORE INTO organisations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(seed.orgId, seed.key, seed.key.toLowerCase(), NOW, NOW)
      .run();
  }
  const store = new T3D1Store(env.DB, seed.orgId);
  const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: seed.orgId });
  const encrypted = await encryptT3Token(TEST_TOKEN, TEST_T3_ENCRYPTION_KEY);
  await store.saveConnection({
    id: seed.hostId, orgId: seed.orgId, mcpUrl: `https://${seed.hostId}.test/mcp`, issuer: `https://${seed.hostId}.test`,
    clientId: "test", encryptedAccessToken: encrypted.ciphertext, tokenIv: encrypted.iv, scope: "mcp:tools",
    expiresAt: NOW + HOUR_MS, now: NOW,
  });
  const project = await storage.createProject({ name: seed.key, key: seed.key });
  await store.upsertProjectMapping({ projectId: project.id, hostId: seed.hostId, t3ProjectId: `project-${seed.key}`, t3ProjectTitle: seed.key });
  const task = await storage.saveTask({ projectId: project.id, title: `${seed.key} task` });
  await store.saveAgentRun({
    id: defaultIdGenerator(), taskId: task.id, hostId: seed.hostId, t3ProjectId: `project-${seed.key}`,
    threadId: `thread-${seed.hostId}`, state: seed.runState, startedAt: NOW, updatedAt: seed.runUpdatedAt,
  });
  if (seed.withWorkQueue) {
    const queues = new D1WorkQueueStore(env.DB, seed.orgId);
    const created = await queues.createQueue({ id: defaultIdGenerator(), prompt: "queue", createdBy: "test", now: NOW });
    await queues.transitionQueue(created.id, "active", NOW);
  }
}

/**
 * Fake T3 MCP host. Every thread it lists is idle with no pending requests, so a run that was
 * working is reconciled to `finished`. Records `<hostId>:<tool>` for each tool call.
 */
function idleT3Host(calls: string[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.json<{ id?: number | string; method: string; params?: { name: string; arguments: Record<string, unknown> } }>();
    const headers = { "mcp-session-id": SESSION_HEADER };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: {
      protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "reconcile-test", version: "1" },
    } }, { headers });
    const hostId = new URL(request.url).hostname.split(".")[0] ?? "";
    const name = body.params?.name ?? "";
    calls.push(`${hostId}:${name}`);
    const payload = name === "t3_thread_list"
      ? { threads: [{ threadId: `thread-${hostId}`, status: "idle", activeRunId: null, pendingRequestCount: 0, pendingBackgroundTasks: [], settled: true }] }
      : { ok: true };
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } }, { headers });
  };
}

describe("Active-run reconciliation (BIT-251)", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  it("reconciles an org with an active run and no work queue, marking an idle thread finished", async () => {
    await seedOrg({ orgId: DEFAULT_ORGANISATION_ID, key: "ACTIVE", hostId: "host-active", runState: "working", runUpdatedAt: NOW });
    const calls: string[] = [];

    await runScheduledActiveRunReconciliation(env, { fetchFn: idleT3Host(calls) });

    const runs = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(runs.map((run) => run.state)).toEqual(["finished"]);
    expect(calls).toContain("host-active:t3_thread_list");
  });

  it("skips orgs that have an open work queue and orgs whose runs have all settled", async () => {
    await seedOrg({ orgId: ORG_QUEUED, key: "QUEUED", hostId: "host-queued", runState: "working", runUpdatedAt: NOW, withWorkQueue: true });
    await seedOrg({ orgId: ORG_IDLE, key: "IDLE", hostId: "host-idle", runState: "finished", runUpdatedAt: NOW });
    await seedOrg({ orgId: DEFAULT_ORGANISATION_ID, key: "ACTIVE", hostId: "host-active", runState: "waiting_for_approval", runUpdatedAt: NOW });
    const reconciled: string[] = [];

    await runScheduledActiveRunReconciliation(env, {
      fetchFn: idleT3Host([]),
      reconcile: (orgId) => {
        reconciled.push(orgId);
        return Promise.resolve();
      },
    });

    expect(reconciled).toEqual([DEFAULT_ORGANISATION_ID]);
  });

  it("reconciles an org whose only run is paused until a provider resets, so the cron can resume it (#BIT-299)", async () => {
    await seedOrg({ orgId: DEFAULT_ORGANISATION_ID, key: "PAUSED", hostId: "host-paused", runState: "limited", runUpdatedAt: NOW });
    const reconciled: string[] = [];

    await runScheduledActiveRunReconciliation(env, {
      fetchFn: idleT3Host([]),
      reconcile: (orgId) => {
        reconciled.push(orgId);
        return Promise.resolve();
      },
    });

    expect(reconciled).toEqual([DEFAULT_ORGANISATION_ID]);
  });

  it("keeps reconciling other organisations when one organisation fails", async () => {
    // The failing organisation's run is older, so it is reconciled first.
    await seedOrg({ orgId: ORG_FAILING, key: "FAILING", hostId: "host-failing", runState: "working", runUpdatedAt: NOW - HOUR_MS });
    await seedOrg({ orgId: DEFAULT_ORGANISATION_ID, key: "ACTIVE", hostId: "host-active", runState: "working", runUpdatedAt: NOW });
    const reconciled: string[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await runScheduledActiveRunReconciliation(env, {
        fetchFn: idleT3Host([]),
        reconcile: async (orgId, t3) => {
          reconciled.push(orgId);
          if (orgId === ORG_FAILING) throw new Error("T3 host exploded");
          await listT3RunsLive(t3);
        },
      });

      expect(reconciled).toEqual([ORG_FAILING, DEFAULT_ORGANISATION_ID]);
      expect(errorSpy).toHaveBeenCalledWith(
        "scheduled active run reconciliation failed",
        expect.objectContaining({ orgId: ORG_FAILING }),
      );
    } finally {
      errorSpy.mockRestore();
    }

    const healthyRuns = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(healthyRuns.map((run) => run.state)).toEqual(["finished"]);
    const failingRuns = await new T3D1Store(env.DB, ORG_FAILING).listAgentRuns();
    expect(failingRuns.map((run) => run.state)).toEqual(["working"]);
  });

  it("syncs a pending T3 interactive question into task.needsHuman in one scheduled cycle without opening the task (#BIT-255)", async () => {
    await seedOrg({ orgId: DEFAULT_ORGANISATION_ID, key: "ASK", hostId: "host-ask", runState: "working", runUpdatedAt: NOW });
    const calls: string[] = [];

    const waitingHost: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.json<{
        id?: number | string;
        method: string;
        params?: { name: string; arguments: Record<string, unknown> };
      }>();
      const headers = { "mcp-session-id": SESSION_HEADER };
      if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
      if (body.method === "initialize") {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "reconcile-test", version: "1" } },
          },
          { headers },
        );
      }
      const hostId = new URL(request.url).hostname.split(".")[0] ?? "";
      const name = body.params?.name ?? "";
      calls.push(`${hostId}:${name}`);
      let payload: unknown = { ok: true };
      if (name === "t3_thread_list") {
        payload = {
          threads: [
            {
              threadId: `thread-${hostId}`,
              status: "waiting",
              activeRunId: null,
              pendingRequestCount: 1,
              pendingBackgroundTasks: [],
              settled: false,
            },
          ],
        };
      } else if (name === "t3_pending_request") {
        const action = body.params?.arguments.action;
        payload =
          action === "list"
            ? { requestIds: ["req-cron-1"] }
            : {
                requestId: "req-cron-1",
                questions: [
                  {
                    id: "q-deploy",
                    header: "Target",
                    question: "Deploy to staging first?",
                    options: [{ label: "Yes" }, { label: "No" }],
                  },
                ],
              };
      }
      return Response.json(
        { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } },
        { headers },
      );
    };

    await runScheduledActiveRunReconciliation(env, { fetchFn: waitingHost });

    const runs = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listAgentRuns();
    expect(runs.map((run) => run.state)).toEqual(["waiting_for_approval"]);
    const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: DEFAULT_ORGANISATION_ID });
    const tasks = await storage.getTasks();
    expect(tasks[0]?.needsHuman).toBe("Target: Deploy to staging first?");
    expect(tasks[0]?.updatedBy).toBe("bitig");
    expect(calls).toContain("host-ask:t3_pending_request");
  });
});
