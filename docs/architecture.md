# Bitig Architecture & Design System

## 1. Monorepo Structure

Bitig is organized as a pnpm 11 monorepo running on Node 26, with strict TypeScript typing, environment-neutral core packages, and specialized runtime applications.

```
bitig/
  packages/
    core/              Domain entities, Zod schemas, StorageProvider contract, in-memory double, contract test suite
    storage-markdown/  MarkdownStorage (FileSystemPort, FileLock, YAML frontmatter codec, @bitig/storage-markdown/node)
    storage-d1/        D1Storage (Drizzle ORM schema, SQL migrations, D1 + optional R2 attachment driver, tenancy/T3/feedback stores)
    mcp-tools/         Shared MCP tool definitions, Zod schemas, and workspace-link (.bitig) discovery
    api-client/        ApiStorage (HTTP REST StorageProvider client)
    cli/               @bitig/cli remote MCP & agent skill provisioner (connect, status, disconnect)
  apps/
    worker/            Cloudflare Worker (Hono REST API, Streamable HTTP MCP, D1/R2/DO/Email bindings, static SPA hosting)
    web/               React 19 + Vite + Tailwind 4 dashboard with Hallmark design tokens
    cli/               Local CLI commands and STDIO MCP server (@bitig/cli-local -> apps/cli/dist/bitig.js)
```

### Module Splits & Code Size Guardrails

ESLint enforces hard size and complexity limits across `**/*.{ts,tsx}` (`max-lines: 300`, `max-lines-per-function: 50`, `max-depth: 3`, `complexity: 10`, `max-params: 4`). Large subsystems are organized into focused folder modules with barrel re-exports:

- **`packages/core/src/`:**
  - `domain/t3/` — T3 host connections, project mappings, run levels, run profiles, worktree git metadata, child run batches, `AgentRuntime`, and provider stop classification (`classifyRunStop`, `pickAvailableModel`).
  - `domain/feedback/` — Public feedback form configs, submission payloads, rate/spam metadata, and schemas.
  - `testing/contract/` — Modular `StorageProvider` contract suite (`projects`, `tasks`, `task-dependencies`, `task-hierarchy`, `task-run-profiles`, `comments`, `checkpoints`, `attachments`, `webhooks`, `bundles`, `abort`, `immutability`, etc.) composed by `runStorageContractSuite`.
- **`packages/mcp-tools/src/`:**
  - `register.ts` wires per-area tool modules under `src/tools/` (`projects`, `tasks`, `task-mutations`, `comments`, `checkpoints`, `attachments`, `webhooks`, `t3`, `run-profiles`, `work-queue`, plus `plan-tools` and `run-tools`) and `doc-tool-list.ts` renders the generated documentation blocks.
- **`packages/storage-d1/src/`:**
  - `D1Storage` implements `StorageProvider`, while Cloudflare-only stores are split into `src/t3/` (`T3D1Store`), `src/feedback/` (`D1FeedbackStore`), auth/tenancy, MCP token, work-queue, failover (`provider_health`, `model_levels`), milestone, and approval-gate stores.
- **`apps/worker/src/`:**
  - HTTP routes live in `src/routes/` (including `routes/t3/*` and `routes/feedback/*`), backed by `src/t3/{service,client,router}/*`, `src/failover/*`, and `src/work-queue/*`.

---

## 2. Dependency Hierarchy & Runtime Isolation

The architecture enforces strict runtime boundaries:

1. **`packages/core`** is environment-neutral:
   - Does not import Node APIs (`fs`, `path`, `os`, `child_process`).
   - Does not import DOM or browser-specific globals.
   - Does not import Cloudflare Workers runtime globals.
   - Bundles safely into browser apps, edge Workers, and CLI executables.

2. **Storage Adapters** depend only on `@bitig/core`:
   - `storage-markdown` abstracts the filesystem behind `FileSystemPort`; Node `fs` code is isolated under `src/node` (`@bitig/storage-markdown/node`).
   - `storage-d1` interacts with Cloudflare D1 via Drizzle ORM (and optionally offloads binary attachments to R2 via `ATTACHMENTS`).
   - `api-client` implements `StorageProvider` over HTTP `fetch`.

3. **Applications** consume storage through the `StorageProvider` interface:
   - `apps/cli` instantiates `MarkdownStorage`.
   - `apps/worker` instantiates `D1Storage` (scoped per organisation in multi-tenant mode).
   - `apps/web` instantiates `ApiStorage` (or `InMemoryStorage` in local tests/sandboxes).

---

## 3. StorageProvider Contract Design

All storage backends implement a unified interface (`packages/core/src/storage/provider.ts`):

```typescript
export interface StorageProvider {
  // Projects
  getProjects(opts?: OperationOptions): Promise<Project[]>;
  getProject(id: string, opts?: OperationOptions): Promise<Project | null>;
  createProject(input: CreateProjectInput, opts?: OperationOptions): Promise<Project>;
  updateProject(id: string, patch: UpdateProjectInput, opts?: OperationOptions): Promise<Project>;
  deleteProject(id: string, opts?: OperationOptions): Promise<void>;

  // Tasks
  getTasks(filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]>;
  getTask(id: string, opts?: OperationOptions): Promise<Task | null>;
  saveTask(input: CreateTaskInput, opts?: OperationOptions): Promise<Task>;
  updateTask(id: string, patch: UpdateTaskInput, opts?: OperationOptions): Promise<Task>;
  deleteTask(id: string, opts?: OperationOptions): Promise<void>;
  completeTask(id: string, opts?: OperationOptions): Promise<Task>;

  // Checkpoints
  getCheckpoints(taskId: string, opts?: OperationOptions): Promise<Checkpoint[]>;
  saveCheckpoint(input: SaveCheckpointInput, opts?: OperationOptions): Promise<Checkpoint>;

  // Comments
  getComments(taskId: string, opts?: OperationOptions): Promise<Comment[]>;
  getComment?(id: string, opts?: OperationOptions): Promise<Comment | null>;
  addComment(input: CreateCommentInput, opts?: OperationOptions): Promise<Comment>;
  deleteComment(id: string, opts?: OperationOptions): Promise<void>;

  // Attachments
  getAttachments(taskId: string, opts?: OperationOptions): Promise<Attachment[]>;
  getAttachment(id: string, opts?: OperationOptions): Promise<AttachmentContent | null>;
  addAttachment(input: CreateAttachmentInput, opts?: OperationOptions): Promise<Attachment>;
  deleteAttachment(id: string, opts?: OperationOptions): Promise<void>;

  // Webhooks
  getWebhooks(filter?: WebhookFilter, opts?: OperationOptions): Promise<Webhook[]>;
  getWebhook(id: string, opts?: OperationOptions): Promise<Webhook | null>;
  getWebhookByToken(token: string, opts?: OperationOptions): Promise<Webhook | null>;
  createWebhook(input: CreateWebhookInput, opts?: OperationOptions): Promise<Webhook>;
  updateWebhook(id: string, patch: UpdateWebhookInput, opts?: OperationOptions): Promise<Webhook>;
  deleteWebhook(id: string, opts?: OperationOptions): Promise<void>;
  recordWebhookTrigger(id: string, opts?: OperationOptions): Promise<Webhook>;

  // Interoperability & Bundles
  exportProject(id: string, opts?: OperationOptions): Promise<ProjectBundle>;
  importProject(bundle: ProjectBundle, opts?: OperationOptions): Promise<Project>;
  exportAll(opts?: OperationOptions): Promise<BackupBundle>;
  importBackup(backup: BackupBundle, opts?: OperationOptions): Promise<void>;
}
```

Every adapter (`InMemoryStorage`, `MarkdownStorage`, `D1Storage`, `ApiStorage`) is verified against `@bitig/core/testing` (`packages/core/src/testing/contract/`), ensuring:

- Standardized `NotFoundError` and `ValidationError` semantics.
- Identical canonical sorting (`compareProjects`, `compareTasks`, `compareComments`, `compareAttachments`, `compareWebhooks`).
- Strict signal cancellation (`AbortSignalLike`) support.
- Immutability of returned copies.

---

## 4. MCP (Model Context Protocol) Architecture

Bitig exposes unified MCP tools (`packages/mcp-tools/src/register.ts`) across two distribution channels:

1. **Local STDIO Server (`apps/cli`):**
   - Activated via `bitig mcp` or `make mcp`.
   - Communicates over standard input/output with MCP clients (Claude Code, Claude Desktop, Cursor, Codex, etc.).
   - Backed directly by `MarkdownStorage` (resolving `.bitig` workspace links automatically when present).

2. **Remote Streamable HTTP Server (`apps/worker`):**
   - Mounted at `/mcp` (provisioned for local agent clients via `@bitig/cli` `connect`).
   - Protected by per-user `btg_...` personal access tokens (`X-Bitig-Org` scoped), managed MCP credentials (`Settings -> MCP Tokens`), or legacy `MCP_AUTH_TOKEN` / `?token=<MCP_URL_TOKEN>`, plus edge rate limiting.
   - Backed by Cloudflare D1 storage and optional T3/run-profile/work-queue ports (`t3Port`, `runProfilePort`, `workQueuePort`).

### Unified Tool Suite

Generated from `packages/mcp-tools` (`node scripts/generate-mcp-docs.mjs`):

<!-- prettier-ignore-start -->
<!-- BEGIN GENERATED MCP TOOLS -->
- **Projects:** `list_projects`, `create_project`, `update_project`, `delete_project`
- **Tasks, Plans & Run Timeline:** `list_tasks`, `next_task`, `get_task`, `add_task`, `update_task`, `set_plan`, `set_plan_step`, `report_checks`, `request_approval`, `complete_task`, `delete_task`, `backfill_ticket_codes`, `sync_umbrella_from_base`, `report_umbrella_base_sync`
- **Comments & Checkpoints:** `list_comments`, `add_comment`, `save_checkpoint`, `resume_from_checkpoint`, `delete_comment`
- **Attachments:** `list_attachments`, `get_attachment`, `add_attachment`, `delete_attachment`
- **Webhooks:** `list_webhooks`, `create_webhook`, `update_webhook`, `delete_webhook`
- **T3 Orchestration & Hierarchy:** `report_t3_git_metadata`, `report_child_merge`, `start_t3_thread`, `start_ready_children`, `list_legacy_hierarchy_inventory`
- **Run Profiles:** `list_run_levels`, `suggest_run_profile`
- **Work Queues:** `plan_work_queue`, `queue_tasks`, `list_work_queues`
<!-- END GENERATED MCP TOOLS -->
<!-- prettier-ignore-end -->

> Note: Explicit legacy hierarchy import (`POST /api/tasks/hierarchy/import`) is an HTTP REST endpoint for human review (`editor+`), not an MCP tool; MCP exposes only the read-only `list_legacy_hierarchy_inventory` inspection tool.

### Execution checkpoints

A checkpoint is one step of a task's sequential execution state, so an agent can resume after an interruption. Over REST the routes are `GET /api/tasks/:id/checkpoints` and `PUT /api/tasks/:id/checkpoints/:step`.

Guarantees (enforced by the shared contract suite and the MCP/REST tests):

- **One checkpoint per `(taskId, stepIndex)`.** Saving a step again overwrites it but keeps its `id` and `createdAt`. Concurrent saves of the same step are last-write-wins; there is no merge.
- **Order is by `stepIndex`.** "Latest" means the highest step index, not the most recently saved one, so re-saving an old step never makes it the resume point.
- **Strict, bounded input.** Unknown fields are rejected; `stepIndex` is a non-negative safe integer; summary is at most 500 characters, next-step instructions 4,000, lists 20 items, metadata values 500 characters. An oversize or malformed save changes nothing.
- **Saving never moves a gate.** A checkpoint does not change status, `pendingApproval`, `needsHuman` or `dependsOn`, and `update_task`/`complete_task` still refuse gated moves.
- **`resume_from_checkpoint` is bounded and live.** It returns the task goal (truncated to 4,000 characters, with a flag), the checklist, the gates computed from the task's _current_ state (never from the snapshot), at most the 10 most recent earlier steps as one-line summaries (plus the count omitted) and the selected checkpoint. The gates are information for the agent: it must not start work while `pendingApproval` is set or a dependency is unfinished.
- **Lifecycle.** Checkpoints stay with their task when it moves to another project, and are deleted with the task or its project. A missing task reads as an empty list; saving to one is `not_found`.
- **Backups.** `ProjectBundle.checkpoints` is optional; bundles made before checkpoints import as before.

Storage: Markdown keeps `<projectId>/<taskId>.checkpoints/<checkpointId>.json`; D1 has a `checkpoints` table with a unique `(task_id, step_index)` index (migration `0012_task_checkpoints.sql`).

---

## 5. Product Scope

Bitig (Turkic for "record/document") is a flexible, edge-ready task and project manager for humans and AI coding agents. Every task belongs to a project. Core logic and UI are separated from storage by the `StorageProvider` interface.

### Storage modes

1. **Local (Markdown as DB):** offline, no network, single-user. Projects are directories; tasks are `.md` files (YAML frontmatter + body). Node `fs` for CLI/desktop; File System Access API in the browser (Chromium only).
2. **Cloudflare (Hono + D1 + R2 + Durable Objects + Cloudflare Email Sending):** multi-user and multi-organisation relational storage via Drizzle ORM. Organisations own projects, tasks, comments, checkpoints, attachments, webhooks, feedback forms, T3 host connections, and work queues with `owner`, `editor`, and `viewer` roles. Users register at `/register` and sign in at `/login` with 6-digit one-time email codes sent via Cloudflare Email Sending (`send_email` binding `EMAIL` with `MAIL_FROM`, or optional `RESEND_API_KEY`) or Nostr NIP-07 keys. Live WebSocket push updates (`/api/realtime`) are scoped per organisation by the `RealtimeHub` Durable Object. Public feedback forms (`/f/:slug` and `/embed.js`, optionally protected by Cloudflare Turnstile) create triage tasks directly in the target project.
   MCP is available over STDIO (local CLI) and Streamable HTTP (Cloudflare, authenticated via per-user `btg_...` access tokens, managed MCP tokens, or legacy MCP tokens). The deployed web UI uses `ApiStorage` with `X-Bitig-Org` organisation scoping.

---

### Notification center (Cloudflare mode)

The header bell lists notifications kept per member in the D1 `notifications` table, outside `StorageProvider`. `publishRealtimeEvent` writes them, so web, MCP, webhook, feedback and cron changes are all covered; a failed write is logged and never fails the change.

- **Events:** run finished, failed or waiting for approval; task needs a human, awaits approval or is completed; comments written by people. A `silent` notification level records nothing.
- **Recipients:** every active member of the organisation, except the author of a comment and the person who made a task change from a signed-in web session.
- **Delivery:** a content-free `notifications.changed` event tells clients to reload their own list. New entries also show as an in-app toast, which needs no browser permission, unless a browser popup was already shown for them.
- **API:** `GET /api/notifications?before=`, `POST /api/notifications/:id/read` and `POST /api/notifications/read-all`, limited to the caller in the active organisation. Viewers may mark their own entries read.
- **Retention:** the daily cron deletes entries older than 90 days.

## 6. Domain Model

- `Project`: `id`, `name`, `description`, `kind`, `createdAt`, `updatedAt`, plus optional `key` (2–10 uppercase characters for ticket codes), `resources` (`repository | issue_tracker | design | documentation | other`), and `archived`.
  - `kind`: `paid | hobby | open_source | personal | internal`; defaults to `hobby`, cannot be cleared.
- `Task`: `id`, `projectId`, `title`, `description`, `status`, `createdAt`, `updatedAt`, `isPublic`, plus optional `parentId` (explicit single-parent, same-project, acyclic containment; stored in D1 via migration `0029_task_parent_id.sql` and in Markdown frontmatter), `dependsOn` (ordering prerequisites, distinct from containment), `dueDate`, `priority`, `labels`, `order`, `number` (for ticket codes like `BIT-12`), `checklist` (`{ text, done, startedAt?, completedAt?, status?, note? }[]`), `checks` (`{ command, status, summary?, checkedAt }[]`), `runProfile` (`{ level, effort?, selection?, touches?, parallelSafe?, reason?, source? }`), `needsHuman`, `pendingApproval` (`true` while a task an agent or webhook created waits for a person's approval), `startedAt`, `completedAt`, `createdBy`, `startedBy`, `completedBy`, `updatedBy`, `activity`, and `commentCount`.
- `Comment`: `id`, `taskId`, `body`, `authorType` (`human | agent`), `createdAt`, plus optional `author` and `authorUserId` / `authorAvatarUrl`.
- `Checkpoint`: `id`, `taskId`, `stepIndex`, `status`, `stateSnapshot`, `createdAt`, `updatedAt`.
- `Attachment`: `id`, `taskId`, `filename`, `mimeType`, `sizeBytes`, `sha256`, `createdAt`, plus optional `createdBy`.
- `Webhook`: `id`, `projectId`, `name`, `provider` (`generic | sentry | jira | github`), `token`, `enabled`, `triggerCount`, `createdAt`, `updatedAt`, plus optional `mapping`, `defaultPriority`, `defaultLabels`, and `lastTriggeredAt`.
- `status`: `todo | in_progress | done | archived`.
- `priority`: `trivial | low | medium | high | urgent` (lowest to highest).
- `dueDate`: calendar date `YYYY-MM-DD` (no time or timezone).
- Timestamps: ISO 8601 UTC strings in the domain; stored as integers in D1.
- **ID strategy:** domain IDs are canonical lowercase UUIDv7 strings (`IdSchema = z.uuidv7()`), with human-friendly ticket codes (`<PROJECT_KEY>-<number>`, e.g. `BIT-332`) accepted by CLI/MCP lookup helpers.
  - Markdown: directory name is `<projectId>`, task filename is `<taskId>.md`, comments live in `<taskId>.comments/<commentId>.md`, attachments live in `<taskId>.files/<attachmentId>.{json,bin}`, checkpoints live in `<taskId>.checkpoints/<checkpointId>.json`, and webhooks live in `_webhooks/<webhookId>.yaml`. IDs and project IDs are derived from the filesystem path and omitted from file frontmatter/body.
  - D1: ID is the primary key.
- `isPublic` is retained for bundle compatibility but has no runtime effect and defaults to `false`.
- `deleteProject` cascades to tasks, comments, checkpoints, attachments, and webhooks (D1: FK `ON DELETE CASCADE`; Markdown: remove `<projectId>/` directory).
- **Hierarchy mode (`HIERARCHY_MODE`):** Defaults to `"explicit"` (exposed on `/health` as `hierarchyMode`), where parent-child containment comes solely from `task.parentId` (separate from `dependsOn`, `#BIT-x` mentions, checklist items, and run ancestry); `"legacy"` enables read-time fallback inference for pre-cutoff workspaces.

---

## 7. Provider Failover (Cloudflare mode)

Bitig keeps a T3 task run going when a model provider hits its usage limit or has a temporary problem (network, overload, timeout). Failover is on by default and applies to task runs on connected T3 hosts, not to project-level threads. Setup and API routes are in [`run-orchestration.md`](run-orchestration.md#8-provider-failover-bit-291).

### Boundary

All decisions live in Bitig. Hosts are reached only through the `AgentRuntime` interface in `@bitig/core` (`listModels`, `launch`, `readRun`, `readContinuationContext`, `switchModel`, `send`, plus `capabilities`). `T3AgentRuntime` in the Worker is the only implementation. T3 reports a stop as text only, so `classifyRunStop` in `@bitig/core` classifies it with pattern tables per provider family (`claude`, `openai`, `gemini`).

```
stop text ─► classifyRunStop ─► provider_health ─► pickAvailableModel ─► AgentRuntime
                                                          │
                                    none available ───────┴──► run `limited` until `resumeAt`
```

### What each stop class does

| Class              | Action                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `usage_limit`      | Marks the provider `limited` until the reset time named in the text, or for **5 hours** when none is named. Moves the run.                                                                       |
| `transient`        | First failure: after about **30 seconds**, sends a continue message to the **same** provider, once. Second failure in a row: marks the provider `degraded` for **15 minutes** and moves the run. |
| `credit`           | No failover; sets `needsHuman` on the task.                                                                                                                                                      |
| `provider_sign_in` | No failover; the normal stop handling applies until the provider is signed in again. A sign-in error at launch pauses the work queue.                                                            |
| anything else      | No failover; the normal stop handling applies, including "Retry on next level up", which is not offered for `usage_limit` or `transient` stops.                                                  |

A new checkpoint or head commit counts as progress: the same-provider retry becomes available again and the loop guard resets. After **3** failovers caused by temporary errors without progress, the next one sets `needsHuman` instead. Failover only acts while the task is `in_progress` and not waiting on a person.

### Model levels and the failover order

- Run levels are the equivalence classes. `model_levels` maps `(organisation, host, provider instance, model)` to one level with a `rank`; rows without a host are organisation-wide defaults that a host's own rows override.
- Only **confirmed** mappings are used for failover and for substituting a model at launch. Family rules and the AI router only create `suggested` rows; `rejected` rows are not suggested again.
- The failover order is per host (`host_provider_orders`). Without a saved order it is **Claude → OpenAI → Gemini** (on hosts that reach Gemini through Antigravity, that is the Antigravity instance), built from the providers the host actually lists. Providers outside those families are not picked unless a saved order includes them.
- The pick takes the first confirmed model at the run's level along the order, skipping unavailable providers; the lowest `rank` wins within a provider. If the level has none available, it tries **one level up**, never down.
- Effort carries over under the target's own option name (`effort`, `reasoningEffort`, `thinking_level`, `thinkingEffort`) when the target model offers that value.

### Provider health ledger

`provider_health` holds one row per `(organisation, host, provider instance, pool)` with `status` (`limited | degraded`), `since`, `until`, `until_source` and `reason`. Hosts can be signed in to different accounts, so a row never affects another host. A row is active until `until`. Every launch reads it: a launch whose provider has an active row starts on an equivalent model instead, and is held or refused when none is available. A usage-limit error from the launch call itself also writes a row.

### Continuing, pausing and resuming

- A run moves **in place** (`switchModel`, then `send`), keeping its thread, worktree, branch and uncommitted edits. If the runtime cannot or refuses to switch, Bitig launches a new `approval-required` session on the same worktree and branch with a prompt built from the checkpoint, live gates, git metadata and recent messages. The Bitig run ID does not change, and `providerHistory` records the superseded session.
- A run **does not switch back** because an old provider recovered. It moves again only if its current provider also fails; providers the run has not visited are tried first, and a visited one gets a new attempt only after its limit or cooldown window ends.
- When no provider is available, the run becomes `limited` with `resumeAt` set to the nearest time one returns. A `limited` run stays active for its task, umbrella batch and work queue entry, but holds no host parallel-run slot except while a continuation is in flight.
- Bitig resumes due runs from live status polls and the Worker cron (every 5 minutes), so without an open dashboard a retry or resume can happen up to one cron interval after it is due. The run's previous provider is preferred if it is available again.
- Each step is a compare-and-set on the run with a short lease and a stable idempotency key, so concurrent polls act once and an interrupted step is repeated without posting twice.

> **Turn off T3's "auto resume at reset" on every host Bitig orchestrates.** Bitig owns resuming. If T3 also resumes the original thread at reset, the same task can be continued twice, or on a provider Bitig has already moved it off.

---

## 8. Security Checklist

- **Dashboard & API auth:** Server-side `__Host-bitig_session` cookies (`HttpOnly`, `Secure`, `SameSite=Strict`) issued after 6-digit one-time email verification (`auth_codes`) or single-use `LoginChallenge` Durable Object NIP-07 signature verification; API clients authenticate with organisation-scoped `btg_...` personal access tokens (`X-Bitig-Org`). Basic Auth is retired.
- **MCP auth:** Per-user `btg_...` personal access tokens, managed MCP tokens (`Settings -> MCP Tokens`), or legacy `MCP_AUTH_TOKEN` / `?token=<MCP_URL_TOKEN>` for header-less clients; no credentials in Bitig's own logs.
- **Validation & isolation:** Zod validation at every boundary, strict `org_id` tenant isolation (`404` on cross-tenant access), CSRF/CORS allowlists, edge rate limiting, and path traversal protection in `MarkdownStorage`.

See `docs/security.md` for details.

---

## 9. Risks

- File System Access API is Chromium-only; Firefox/Safari need CLI or download/upload fallback.

---

## 10. Roadmap

The roadmap (phases P0–P7) and all follow-up work are tracked as tasks in Bitig itself, labeled `roadmap` and by phase (`P0`…`P7`), not in Markdown files.
