# Bitig Architecture & Design System

## 1. Monorepo Structure

Bitig is organized as a pnpm monorepo with strict TypeScript typing, environment-neutral core packages, and specialized runtime applications.

```
bitig/
  packages/
    core/              Domain entities, Zod schemas, StorageProvider contract, in-memory double
    storage-markdown/  MarkdownStorage (FileSystemPort, FileLock, YAML frontmatter codec)
    storage-d1/        D1Storage (Drizzle ORM schema, SQL migrations, D1 driver)
    mcp-tools/         MCP tool definitions and schema registrations
    api-client/        ApiStorage (HTTP REST StorageProvider client)
  apps/
    worker/            Cloudflare Worker (Hono REST API, HTTP MCP, D1 binding, static asset hosting)
    web/               React + Vite dashboard with Hallmark design tokens
    cli/               Local CLI commands and STDIO MCP server
```

---

## 2. Dependency Hierarchy & Runtime Isolation

The architecture enforces strict runtime boundaries:

1. **`packages/core`** is environment-neutral:
   - Does not import Node APIs (`fs`, `path`, `os`, `child_process`).
   - Does not import DOM or browser-specific globals.
   - Does not import Cloudflare Workers runtime globals.
   - Bundles safely into browser apps, edge Workers, and CLI executables.

2. **Storage Adapters** depend only on `@bitig/core`:
   - `storage-markdown` abstracts the filesystem behind `FileSystemPort`.
   - `storage-d1` interacts with D1 via Drizzle ORM.

3. **Applications** consume storage through the `StorageProvider` interface:
   - `apps/cli` instantiates `MarkdownStorage`.
   - `apps/worker` instantiates `D1Storage`.
   - `apps/web` instantiates `ApiStorage` for D1-backed deployments.

---

## 3. StorageProvider Contract Design

All storage backends implement a unified interface:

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

  // Comments
  getComments(taskId: string, opts?: OperationOptions): Promise<Comment[]>;
  getComment?(id: string, opts?: OperationOptions): Promise<Comment | null>;
  addComment(input: CreateCommentInput, opts?: OperationOptions): Promise<Comment>;
  deleteComment(id: string, opts?: OperationOptions): Promise<void>;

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

Every adapter is verified against `@bitig/core/testing` contract test suite, ensuring:
- Standardized `NotFoundError` and `ValidationError` semantics.
- Identical canonical sorting (`compareProjects` and `compareTasks`).
- Strict signal cancellation (`AbortSignalLike`) support.
- Immutability of returned copies.

---

## 4. MCP (Model Context Protocol) Architecture

Bitig exposes unified MCP tools across two distribution channels:

1. **Local STDIO Server (`apps/cli`):**
   - Activated via `bitig mcp` or `make mcp`.
   - Communicates over standard input/output with MCP desktop clients (e.g. Claude Desktop, Cursor).
   - Backed directly by `MarkdownStorage`.

2. **Remote Streamable HTTP Server (`apps/worker`):**
   - Mounted at `/mcp`.
   - Protected by Bearer token authentication (or `?token=<MCP_URL_TOKEN>` for clients that cannot send headers) and edge rate limiting.
   - Backed by Cloudflare D1 storage.

### Unified Tool Suite:
- **Projects:** `list_projects`, `create_project`, `update_project`, `delete_project`
- **Tasks:** `list_tasks`, `get_task`, `add_task`, `update_task`, `complete_task`, `delete_task`, `backfill_ticket_codes`
- **Hierarchy (Cloudflare / explicit containment):** `list_legacy_hierarchy_inventory`, `import_explicit_hierarchy`
- **Comments:** `list_comments`, `add_comment`, `delete_comment`
- **Checkpoints:** `save_checkpoint`, `resume_from_checkpoint`
- **Webhooks:** `list_webhooks`, `create_webhook`, `update_webhook`, `delete_webhook`

### Execution checkpoints

A checkpoint is one step of a task's sequential execution state, so an agent can resume after an interruption. Over REST the routes are `GET /api/tasks/:id/checkpoints` and `PUT /api/tasks/:id/checkpoints/:step`.

Guarantees (enforced by the shared contract suite and the MCP/REST tests):
- **One checkpoint per `(taskId, stepIndex)`.** Saving a step again overwrites it but keeps its `id` and `createdAt`. Concurrent saves of the same step are last-write-wins; there is no merge.
- **Order is by `stepIndex`.** "Latest" means the highest step index, not the most recently saved one, so re-saving an old step never makes it the resume point.
- **Strict, bounded input.** Unknown fields are rejected; `stepIndex` is a non-negative safe integer; summary is at most 500 characters, next-step instructions 4,000, lists 20 items, metadata values 500 characters. An oversize or malformed save changes nothing.
- **Saving never moves a gate.** A checkpoint does not change status, `pendingApproval`, `needsHuman` or `dependsOn`, and `update_task`/`complete_task` still refuse gated moves.
- **`resume_from_checkpoint` is bounded and live.** It returns the task goal (truncated to 4,000 characters, with a flag), the checklist, the gates computed from the task's *current* state (never from the snapshot), at most the 10 most recent earlier steps as one-line summaries (plus the count omitted) and the selected checkpoint. The gates are information for the agent: it must not start work while `pendingApproval` is set or a dependency is unfinished.
- **Lifecycle.** Checkpoints stay with their task when it moves to another project, and are deleted with the task or its project. A missing task reads as an empty list; saving to one is `not_found`.
- **Backups.** `ProjectBundle.checkpoints` is optional; bundles made before checkpoints import as before.

Storage: Markdown keeps `<projectId>/<taskId>.checkpoints/<checkpointId>.json`; D1 has a `checkpoints` table with a unique `(task_id, step_index)` index (migration `0012_task_checkpoints.sql`).

---

## 5. Product Scope

Bitig (Turkic for "record/document") is a flexible, edge-ready task and project manager. Every task belongs to a project. Core logic and UI are separated from storage by the `StorageProvider` interface.

### Storage modes
1. **Local (Markdown as DB):** offline, no network, single-user. Projects are directories; tasks are `.md` files (YAML frontmatter + body). Node `fs` for CLI/desktop; File System Access API in the browser (Chromium only).
2. **Cloudflare (Hono + D1 + Durable Objects + Cloudflare Email Sending):** multi-user and multi-organisation relational storage via Drizzle ORM. Organisations own projects, tasks, comments, checkpoints, attachments, and webhooks with `owner`, `editor`, and `viewer` roles. Users register at `/register` and sign in at `/login` with 6-digit one-time email codes sent via Cloudflare Email Sending (`send_email` binding `EMAIL`) or allowlisted Nostr NIP-07 keys. Live WebSocket push updates (`/api/realtime`) are scoped per organisation by the `RealtimeHub` Durable Object.
MCP is available over STDIO (local CLI) and Streamable HTTP (Cloudflare, authenticated via per-user `btg_...` access tokens or legacy MCP tokens). The deployed web UI uses `ApiStorage` with `X-Bitig-Org` organisation scoping.

---

## 6. Domain Model

- `Project`: `id`, `name`, `description`, `kind`, `createdAt`, `updatedAt`, plus optional `key` (2–10 uppercase characters for ticket codes), `resources` (`repository | issue_tracker | design | documentation | other`), and `archived`.
  - `kind`: `paid | hobby | open_source | personal | internal`; defaults to `hobby`, cannot be cleared.
- `Task`: `id`, `projectId`, `title`, `description`, `status`, `createdAt`, `updatedAt`, `isPublic`, plus optional `parentId` (explicit single-parent, same-project, acyclic containment; stored in D1 via migration `0029_task_parent_id.sql` and in Markdown frontmatter), `dependsOn` (ordering prerequisites, distinct from containment), `dueDate`, `priority`, `labels`, `order`, `number` (for ticket codes like `BIT-12`), `checklist` (`{ text, done, startedAt?, completedAt? }[]`), `needsHuman`, `pendingApproval` (`true` while a task an agent or webhook created waits for a person's approval), `startedAt`, `completedAt`, `createdBy`, `startedBy`, `completedBy`, `updatedBy`, `activity`, and `commentCount`.
- `Comment`: `id`, `taskId`, `body`, `authorType` (`human | agent`), `createdAt`, plus optional `author`.
- `Webhook`: `id`, `projectId`, `name`, `provider` (`generic | sentry | github | linear`), `token`, `enabled`, `triggerCount`, `createdAt`, `updatedAt`, plus optional `mapping`, `defaultPriority`, `defaultLabels`, and `lastTriggeredAt`.
- `status`: `todo | in_progress | done | archived`.
- `priority`: `trivial | low | medium | high | urgent` (lowest to highest).
- `dueDate`: calendar date `YYYY-MM-DD` (no time or timezone).
- Timestamps: ISO 8601 UTC strings in the domain; stored as integers in D1.
- **ID strategy:** domain IDs are opaque strings (UUIDv7 or user-defined slug identifiers).
  - Markdown: directory name is `<projectId>`, task filename is `<taskId>.md`. IDs and project IDs are derived from the filesystem path and omitted from file frontmatter/body.
  - D1: ID is the primary key.
- `isPublic` is retained for bundle compatibility but has no runtime effect and defaults to `false`.
- `deleteProject` cascades to tasks, comments, and webhooks (D1: FK `ON DELETE CASCADE`; Markdown: remove directory).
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

| Class | Action |
| --- | --- |
| `usage_limit` | Marks the provider `limited` until the reset time named in the text, or for **5 hours** when none is named. Moves the run. |
| `transient` | First failure: after about **30 seconds**, sends a continue message to the **same** provider, once. Second failure in a row: marks the provider `degraded` for **15 minutes** and moves the run. |
| `credit` | No failover; sets `needsHuman` on the task. |
| `provider_sign_in` | No failover; the normal stop handling applies until the provider is signed in again. A sign-in error at launch pauses the work queue. |
| anything else | No failover; the normal stop handling applies, including "Retry on next level up", which is not offered for `usage_limit` or `transient` stops. |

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

- Dashboard sign-in: the Worker issues a short-lived single-use challenge, verifies an allowlisted NIP-07 signature, then sets an HMAC-signed `__Host-` session cookie. Basic Auth remains for API clients only.
- MCP: Bearer token, or a separate URL token for header-less clients; no credentials in Bitig's own logs.
- Input validation with zod at every boundary; path traversal protection in `MarkdownStorage`.

See `docs/security.md` for details.

---

## 9. Risks

- File System Access API is Chromium-only; Firefox/Safari need CLI or download/upload fallback.

---

## 10. Roadmap

The roadmap (phases P0–P7) and all follow-up work are tracked as tasks in Bitig itself, labeled `roadmap` and by phase (`P0`…`P7`), not in Markdown files.

