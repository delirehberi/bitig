# Bitig

Bitig (Old Turkic for _record_ or _document_) is a flexible, edge-ready task and project manager designed for humans and AI agents. It uses local-first Markdown storage for the CLI and Cloudflare D1 for the deployed dashboard.

## Features

- **Local Markdown Storage:** Plaintext `.md` files and YAML metadata on disk. Path-as-identity (`<projectId>/<taskId>.md`), no database required.
- **Unix & XDG Base Directory Standard:** Clean separation of user data, configuration, and runtime locks following Unix best practices.
- **Model Context Protocol (MCP):** First-class STDIO MCP server (`bitig mcp`) and remote Streamable HTTP MCP endpoint (`/mcp`) exposing annotated tools for projects, tasks, plans, checkpoints, attachments, webhooks, run profiles, T3 orchestration, and work queues.
- **Workspace Linking:** Automatic project binding via `.bitig` in workspace root directories.
- **Ticket Codes:** Every task gets a short code like `BIT-12` (project key + number) that works wherever a task ID does.
- **Strict & Type-Safe:** 100% strict TypeScript, enforced size and complexity limits, comprehensive contract test suites, zero `any`.

---

## Architecture & Packages

```
bitig/
  packages/
    core/              Domain types, Zod schemas, StorageProvider, T3/feedback domain, contract tests
    storage-markdown/  MarkdownStorage engine (fs abstraction, YAML frontmatter, locking)
    storage-d1/        D1 / Drizzle ORM storage adapter and T3, feedback, auth, and queue stores
    mcp-tools/         Shared MCP tool modules (src/tools/*), schema annotations, .bitig discovery
    api-client/        StorageProvider implementation over Hono REST API
    cli/               Remote MCP & agent skill provisioner (@bitig/cli: connect, status, disconnect)
  apps/
    cli/               Local CLI (`bitig`) and STDIO MCP server (`bitig mcp`)
    worker/            Cloudflare Workers API, Streamable HTTP MCP, T3 orchestration, feedback forms
    web/               React 19 + Vite + Tailwind 4 dashboard (Hallmark design system)
```

---

## Directory & File Layout

Bitig follows the **XDG Base Directory Specification**:

| Target             | Path                                                                 | Override Priority                                              |
| :----------------- | :------------------------------------------------------------------- | :------------------------------------------------------------- |
| **Data Directory** | `~/.local/share/bitig/` (`$XDG_DATA_HOME/bitig`)                     | `--data-dir` > `$BITIG_DATA_DIR` > `config.yaml` > XDG default |
| **Config File**    | `~/.config/bitig/config.yaml` (`$XDG_CONFIG_HOME/bitig/config.yaml`) | `--config` > `$BITIG_CONFIG` > XDG default                     |
| **Runtime Lock**   | `/run/user/<uid>/bitig/` (`$XDG_RUNTIME_DIR/bitig/`)                 | Falls back to `<dataDir>/.bitig.lock`                          |

### Storage Structure

```
~/.local/share/bitig/
  ├── 019253ec-5a1e-7230-a89e-0123456789ab/
  │   ├── _project.yaml
  │   ├── _webhooks/
  │   │   └── 019253ec-6b2f-7310-8a1b-0123456789cd.yaml
  │   ├── 019253ec-7c30-7420-9b2c-0123456789ef.md
  │   ├── 019253ec-7c30-7420-9b2c-0123456789ef.comments/
  │   ├── 019253ec-7c30-7420-9b2c-0123456789ef.checkpoints/
  │   └── 019253ec-7c30-7420-9b2c-0123456789ef.files/
  └── 019253ed-1122-7530-ac3d-fedcba987654/
      └── _project.yaml
```

- Each project directory and entity filename is a validated UUIDv7 (`projectId`, `taskId`, `commentId`, `checkpointId`, `attachmentId`, `webhookId`); non-UUIDv7 entries (such as `.git` or scratch notes) are ignored.
- `_project.yaml` contains project metadata (`name`, `description`, `kind`, `key`, `resources`, `archived`, `createdAt`, `updatedAt`).
- `_webhooks/<webhookId>.yaml` stores incoming webhook configuration for the project.
- `<taskId>.md` contains YAML frontmatter (`title`, `status`, `priority`, `dueDate`, `labels`, `order`, `number`, `parentId`, `dependsOn`, `checklist`, `needsHuman`, `pendingApproval`, `createdAt`, `updatedAt`, and actor/activity fields) and the Markdown body description.
- `<taskId>.comments/<commentId>.md` holds one comment each: frontmatter (`authorType`, `author`, `createdAt`) and the comment as the Markdown body.
- `<taskId>.checkpoints/<checkpointId>.json` holds one sequential execution checkpoint per step.
- `<taskId>.files/<attachmentId>.json` and `<attachmentId>.bin` store attachment metadata (`name`, `mimeType`, `size`, `createdAt`, `createdBy`) and raw bytes (in Cloudflare mode, metadata lives in D1 `attachments` and blobs in R2 `ATTACHMENTS`).
- Redundant IDs are not stored inside file contents; paths are identity.

---

## Installation & Setup

### Prerequisites

- Node.js >= 26 (pinned in `.nvmrc`; `make` loads it via `nvm` automatically when available)
- pnpm >= 11 (`pnpm@11.7.0`)

### Build from Source

```bash
git clone https://github.com/delirehberi/bitig.git
cd bitig
make install
make build
```

Run the local CLI through `make` (`make cli ARGS="paths"`), add `apps/cli/dist` to your `PATH`, or link it globally under Node 26:

```bash
cd apps/cli && pnpm link --global
```

---

## CLI Usage

### Inspect Resolved Paths

```bash
bitig paths
bitig paths --json
```

### Initialize a Project Link in a Workspace

Creates a `.bitig` file in the current directory (creating a new project or linking an existing project ID):

```bash
bitig init --name "My Project"
bitig init --project 019253ec-5a1e-7230-a89e-0123456789ab --force
```

### Project Management

```bash
# List projects (table, TSV when piped, or JSON)
bitig projects list
bitig projects list --json

# Create a project (IDs are UUIDv7; --key sets the ticket prefix, e.g. BIT for BIT-1)
bitig projects create "Bitig Development" --key BIT --kind open_source --description "Task manager for edge and local"

# Show project details and links (by project ID or key)
bitig projects show BIT

# Link outside resources (repository, issue_tracker, design, documentation, other); positions are 1-based
bitig projects link add BIT https://github.com/acme/bitig --type repository --label GitHub
bitig projects link edit BIT 1 --label "GitHub (main)"
bitig projects link remove BIT 1

# Update a project
bitig projects update BIT --name "Bitig (Core)" --kind hobby

# Delete a project (cascades to all project tasks, comments, and webhooks)
bitig projects delete BIT
```

### Task Management

```bash
# List tasks (auto-detects project from .bitig if in a linked workspace)
bitig tasks list
bitig tasks list --project BIT

# Add a task (reads description from --description, stdin '-', or $EDITOR via --edit)
bitig tasks add "Implement MCP Server" --project BIT --priority urgent --due 2026-10-15 --description "STDIO and HTTP transports"

# Show task details (by ticket code or UUIDv7)
bitig tasks show BIT-1

# Update task status, priority, or labels
bitig tasks update BIT-1 --status in_progress --labels "mcp,cli"

# Subtasks (checklist); positions are 1-based, progress shows as (1/2) in lists
bitig tasks item add BIT-1 "Write release notes"
bitig tasks item add BIT-1 "Verify clean clone commands"
bitig tasks item check BIT-1 1
bitig tasks item uncheck BIT-1 1
bitig tasks item rename BIT-1 2 "Verify README commands"
bitig tasks item move BIT-1 2 1
bitig tasks item remove BIT-1 2

# Needs a human: flag what the task waits on a person for, list those tasks, clear once answered
bitig tasks update BIT-1 --needs-human "Approve the schema change"
bitig tasks list --needs-human
bitig tasks update BIT-1 --clear-needs-human

# Approval: tasks agents add over MCP, and tasks webhooks create, wait for you to approve them
bitig tasks list --awaiting-approval
bitig tasks approve BIT-1

# Dependencies: a task waiting on unfinished tasks cannot be started or completed until they are done or archived.
# You can override it; the override is recorded in the task's activity. Agents (MCP) cannot.
bitig tasks add "Signup" --project BIT --depends-on BIT-1   # by code or ID; update replaces the list
bitig tasks update BIT-2 --clear-depends-on
bitig tasks done BIT-2 --override-blocked

# Comments: context agents keep on a task, and answers people give (oldest first, Markdown)
bitig tasks comment add BIT-1 "Use the staging key"     # no text opens $EDITOR, '-' reads stdin
bitig tasks comment add BIT-1 - --agent --author claude < notes.md
bitig tasks comment list BIT-1
bitig tasks comment delete 019253ec-7b2f-7a10-9c3d-0123456789ab

# Mark task as completed (done)
bitig tasks done BIT-1

# Delete a task
bitig tasks delete BIT-1
```

### Ticket Codes

Each project has a key (`BIT`, derived from the first letters of its name unless you pass `--key`), and each task gets the next number in its project. Together they form the task's code, `BIT-12`, which the CLI and MCP tools accept anywhere a task ID goes; a project key works wherever a project ID goes.

```bash
bitig projects create "Bitig" --key BIT
bitig tasks add "Write release notes" --project BIT   # Created task BIT-1
bitig tasks done bit-1

# Projects and tasks created before ticket codes: give them a key and number (oldest first). Safe to rerun.
bitig tasks backfill-codes
```

Numbers are never reused while their task exists. Deleting the newest task frees its number for the next one. Moving a task to another project gives it the next number there. Changing a project's key renames every code in it.

### Export, Import, Backup & Restore

Bitig enables data portability between Markdown and D1:

```bash
# Export a project and all its tasks to a JSON bundle
bitig export <projectId>
bitig export <projectId> --file my-project-backup.json

# Import a project bundle into active storage
bitig import my-project-backup.json

# Create full system backup of all projects and tasks
bitig backup
bitig backup --file bitig-full-backup.json

# Restore full system backup
bitig restore bitig-full-backup.json
```

---

## MCP Server Configuration

Bitig includes both a local STDIO MCP server (`bitig mcp`) and a remote Streamable HTTP MCP server (`/mcp` on Cloudflare Workers) for AI coding assistants (Claude Code, Claude Desktop, Cursor, Antigravity, Gemini CLI, Codex, Cline, etc.).

### Local STDIO Configuration

Add the server to your assistant's MCP configuration (`mcpServers`):

```json
{
  "mcpServers": {
    "bitig": {
      "command": "bitig",
      "args": ["mcp"]
    }
  }
}
```

Or run against an explicit data directory:

```json
{
  "mcpServers": {
    "bitig": {
      "command": "bitig",
      "args": ["mcp", "--data-dir", "/path/to/custom/tasks"]
    }
  }
}
```

### Remote MCP & Skill Provisioner (`@bitig/cli`)

To authenticate against a deployed Cloudflare Bitig instance and configure local coding agents and skills automatically:

```bash
node packages/cli/dist/index.js connect --url https://your-bitig.example/mcp --token <token>
node packages/cli/dist/index.js status
node packages/cli/dist/index.js disconnect --yes
```

### MCP Tools Provided

Generated from `packages/mcp-tools/src/register.ts` (`pnpm --filter @bitig/mcp-tools run generate-docs`, verified by `make test`):

<!-- prettier-ignore-start -->
<!-- BEGIN GENERATED MCP TOOLS -->
1. `list_projects` - List projects in Bitig storage, optionally filtered by archived status.
2. `create_project` - Create a new project, optionally bound to an existing folder on a selected T3 Code host.
3. `update_project` - Update project metadata (name, description, kind, resources, key, archived), or attach/reattach/detach a T3 host folder (workspaceRoot, hostId, force).
4. `delete_project` - Permanently delete a project and all its tasks.
5. `list_tasks` - List tasks with their ticket codes, optionally filtered by project ID or key, to the tasks that need a human, to the tasks awaiting approval, or to blocked tasks.
6. `next_task` - Pick up project work without listing its history.
7. `get_task` - Get a task by its ID or ticket code (e.g. BIT-12), with its comments and attachments oldest first, its runProfile and resolved model selection, explicit parent and direct children, the tasks it mentions (#BIT-12 in its description, subtasks or comments) as mentions, the tasks that mention it as mentionedIn, the tasks it depends on as dependsOn, the tasks that depend on it as dependents, and the unfinished ones it waits on as blockedBy.
8. `add_task` - Add a new task to a project in Backlog (status todo, awaiting approval).
9. `update_task` - Update task fields (set null to clear optional fields).
10. `set_plan` - Write the run plan as the task's checklist, one unchecked step per entry, in order.
11. `set_plan_step` - Set one step of the task's checklist (the run plan) to todo, doing, done or skipped without resending the list.
12. `report_checks` - Record the final result of a check command (e.g. 'make check', a test run) in the task's run timeline.
13. `request_approval` - Ask a person to approve a risky action before you take it, when the run prompt lists an approval gate for it (deleting files, changing a person-written plan, adding dependencies or migrations, running commands outside the project's known checks).
14. `complete_task` - Mark a task as completed/done (idempotent).
15. `delete_task` - Permanently delete a task by ID or ticket code.
16. `backfill_ticket_codes` - Give projects created before ticket codes a key and number their tasks, oldest first.
17. `list_comments` - List a task's comments, oldest first.
18. `add_comment` - Add a Markdown comment to a task: context worth keeping for later, a decision, or a question for a person.
19. `save_checkpoint` - Save where you are on a task so work can resume after an interruption.
20. `resume_from_checkpoint` - Get what you need to continue a task: its goal, checklist, current approval/needsHuman/dependency gates, a bounded recent history of earlier steps, and the checkpoint to resume from (the latest step, or the given stepIndex).
21. `delete_comment` - Permanently delete a comment by its ID.
22. `list_attachments` - List a task's file attachments (metadata only), oldest first.
23. `get_attachment` - Get a file attachment by ID.
24. `add_attachment` - Attach a file (Markdown, plain text, JSON, CSV, YAML, XML, PDF, image, or archive) to a task.
25. `delete_attachment` - Permanently delete a file attachment by its ID.
26. `list_webhooks` - List incoming webhooks, optionally filtered by project ID or key.
27. `create_webhook` - Create an incoming webhook endpoint for a project.
28. `update_webhook` - Update a webhook's configuration, field mapping, enabled state, or rotate its secret token (regenerateToken: true).
29. `delete_webhook` - Permanently delete a webhook by its ID.
30. `report_t3_git_metadata` - Record Git metadata for the current task run (branch, headSha, worktreePath, dirty / uncommittedChanges, changedPaths, diffStat, pullRequestUrls).
31. `report_child_merge` - Record that an umbrella task's T3 session merged a finished child task's branch into the umbrella's integration branch (`merged_at` / `merged_sha`).
32. `sync_umbrella_from_base` - Ask an umbrella task's active T3 session to merge or rebase the repository base branch (default master) into its integration branch/worktree.
33. `report_umbrella_base_sync` - Record the outcome of syncing an umbrella branch from base.
34. `start_t3_thread` - Launch a T3 Code thread for a task on the connected T3 host.
35. `start_ready_children` - Pick the next parallel-safe batch of child tasks for an umbrella task (tasks with explicit parentId set to the umbrella in explicit mode), start them in T3 with worktree isolation branching from the umbrella's reported branch/head and their resolved run profiles, and return what started and why the rest were skipped.
36. `list_legacy_hierarchy_inventory` - Read-only inventory of legacy inferred parent-child relationships (from run ancestry, mentions, checklists, and reverse dependencies) with provenance and conflict flags so humans can review before importing into explicit task.parentId.
37. `list_run_levels` - List the organisation's ordered run levels (key, label, description, order, and mapped model selection when configured) so agents can choose valid level keys for task runProfile and start_t3_thread.
38. `suggest_run_profile` - Suggest a run profile (level, effort, touches, parallelSafe, reason, confidence) for a task using the organisation's configured AI router.
39. `plan_work_queue` - Preview how a free-text prompt (or explicit ticket code list) would be parsed and planned into a work queue across projects, lanes, waves and run selections.
40. `queue_tasks` - Queue the listed tasks as a work queue, from ticket codes (e.g. BIT-92) you plan or choose.
41. `list_work_queues` - List work queues with their entries (position, lane, status, task code and title).
<!-- END GENERATED MCP TOOLS -->
<!-- prettier-ignore-end -->

Host-backed orchestration, run-timeline, AI-router, and work-queue tools (`report_checks`, `request_approval`, `report_t3_git_metadata`, `report_child_merge`, `start_t3_thread`, `start_ready_children`, `suggest_run_profile`, `plan_work_queue`, `queue_tasks`, `list_work_queues`, and `workspaceRoot` host binding on `create_project`/`update_project`) require Cloudflare `/mcp` with the corresponding runtime callbacks configured; see [`docs/run-orchestration.md`](./docs/run-orchestration.md).

### Bundled Agent Skill (`bitig-planning`)

Bitig ships with an agent skill at [`skills/bitig-planning/SKILL.md`](./skills/bitig-planning/SKILL.md) that teaches AI coding assistants to record plans, roadmaps, and code-review findings directly in Bitig via MCP instead of scattering `TODO.md` or `ROADMAP.md` files across repositories.

Symlink it into your agent's skills directory:

```bash
# Claude Code
mkdir -p ~/.claude/skills
ln -s "$(pwd)/skills/bitig-planning" ~/.claude/skills/bitig-planning

# Shared agents directory (~/.agents/skills)
mkdir -p ~/.agents/skills
ln -s "$(pwd)/skills/bitig-planning" ~/.agents/skills/bitig-planning
```

### Workspace Auto-Linking for Agents

When working inside a codebase with an AI assistant:

1. The assistant checks for a `.bitig` file at the repository root.
2. If absent, the assistant prompts to create one or links to an existing project ID (`bitig init`).
3. Once linked, tasks default to the workspace project without needing to pass `projectId` repeatedly.

---

## Configuration File (`config.yaml`)

You can configure the default data directory in `~/.config/bitig/config.yaml` (validated strictly; unknown keys are rejected):

```yaml
# Override the data storage directory
data_dir: ~/.local/share/bitig
```

To bind a repository to a default project, run `bitig init` inside the workspace root (writes `.bitig`).

---

## Provider Failover (Cloudflare Mode)

When a T3 task run stops because a provider hit its usage limit or had a temporary error, Bitig continues the same task on another provider. It is on by default.

- **Before launch:** a provider that is limited or degraded on the host is skipped, and the task starts on an equivalent model.
- **Failover order:** Claude → OpenAI → Gemini by default (Antigravity where that is how the host reaches Gemini). An organisation owner can change it per host.
- **Model levels:** models on the same run level count as equivalent. If no provider has one available, Bitig goes one level up, never down. Only mappings a person has confirmed are used.
- **Provider health:** limits and cooldowns are recorded per organisation **and host**, and shared by every task on that host.
- **Timing:** a temporary error is retried once on the same provider after about 30 seconds; a second failure switches providers and cools the first down for 15 minutes. A usage limit with no stated reset time is assumed to last 5 hours.
- **All providers out:** the run is paused as `limited` and Bitig resumes it at the nearest reset. A run does not switch back just because its earlier provider recovered.

**Setup:**

1. **Turn off T3's "auto resume at reset" on every host Bitig orchestrates.** Bitig does the resuming; leaving it on can continue the same task twice.
2. Connect the host in **Settings**, then open **Settings → Organisation → Model levels**, pick the host, click **Suggest levels for new models**, and confirm the mappings for at least two providers. Check the **Failover order** and save.

Details: [`docs/architecture.md`](./docs/architecture.md#7-provider-failover-cloudflare-mode) and [`docs/run-orchestration.md`](./docs/run-orchestration.md#8-provider-failover-bit-291).

---

## Development & Testing

All Make targets load Node 26 from `.nvmrc` automatically when `nvm` is installed:

```bash
# Install dependencies from the frozen lockfile
make install

# Run lint + typecheck + build + test (same order as CI)
make check

# Individual commands
make lint                             # Runs eslint . --max-warnings=0
make lint-prune                       # Prunes resolved entries from eslint-suppressions.json
make typecheck                        # Runs tsc -b across project references
make build                            # Builds all packages and apps (worker last)
make test                             # Runs Vitest across all packages plus release script tests
make test TEST_FILTER=@bitig/worker   # Runs one package without unrelated suites
make test TEST_FILTER=@bitig/web TEST_ARGS=src/components/settings # Focused tests
make dev                              # Applies local D1 migrations, then runs wrangler dev + vite
make cli ARGS="tasks list"            # Runs the built local CLI
make mcp                              # Runs the built STDIO MCP server
make e2e                              # Runs Playwright browser lifecycle tests against local dev
```

### Versioning

Every worker build, dev start, test run and deploy runs `scripts/generate-build-info.mjs`, which writes the gitignored `apps/worker/src/build-info.generated.ts`. Each run records the Git commit (`HEAD`), whether tracked files are dirty, and a new random build ID, so the version changes with every commit and every deployment:

```
<package version>+<short commit>[.dirty].<build id>   e.g. 0.0.0+820a45791be9.3f2c9e1a-...
```

The worker serves this identity without authentication at `GET /api/version` (`version`, `commit`, `dirty`, `buildId`, `builtAt`). Outside a Git checkout the commit is reported as `unknown`. `make install` (`pnpm install`) also generates the file via `prepare`, so typechecking works on a fresh clone.

`make deploy` automatically bumps the root `package.json` SemVer version (`major`, `minor`, or `patch`) by comparing commits since the hash recorded in `.deploy` (falling back to the latest `vX.Y.Z` tag on the first deploy), commits `package.json` and `.deploy` locally, builds the web app, applies remote D1 migrations, deploys the worker, and rolls back automatically if deployment fails. Preview with `make deploy DRY_RUN=1`.

---

## Multi-User & Authentication (Cloudflare Mode)

In Cloudflare (`D1`) mode, Bitig supports multi-user accounts and multi-organisation tenancy:

- **Organisations & Roles:** Every project, task, comment, checkpoint, attachment, and webhook belongs to an organisation. Each member has an `owner`, `editor`, or `viewer` role, and project keys (`BIT`) are unique per organisation.
- **Open Registration & One-Time Email Codes:** Visitors can sign up at `/register` and sign in at `/login` using 6-digit verification codes sent via **Cloudflare Email Sending** (`send_email` binding `EMAIL` in `apps/worker/wrangler.jsonc` and `MAIL_FROM`, with optional `RESEND_API_KEY` fallback). Newly registered users without an organisation are guided through onboarding to create their first organisation before entering the workspace.
- **Bootstrap Admin & Default Organisation:** Set `BOOTSTRAP_ADMIN_EMAIL` and `SESSION_SECRET` on the Worker. On startup, the Worker ensures the bootstrap admin user and a `default` organisation exist and migrates any pre-multi-user projects into that organisation.
- **Server-Side Sessions & Per-User Access Tokens:** Browser sessions are stored in D1 (`sessions`) and presented via `__Host-bitig_session`. Users can issue per-user personal access tokens (`btg_...`) scoped to an organisation in **Settings → Sessions & API Tokens** (`/settings/security`) and pass `X-Bitig-Org: <slug>` when calling `/api/*` or `/mcp`.
- **Nostr Identity:** Anyone with a NIP-07 extension can register and sign in on `/login` as an ordinary user. Keys in `NOSTR_AUTH_PUBKEYS` become platform admins and owners of the default organisation. On sign-in the Worker fills empty profile fields (display name, avatar, verified NIP-05) from the key's Nostr profile. Users can repeat this with **Fetch my profile from Nostr** on the Edit Profile page. Set `NOSTR_PROFILE_RELAYS` (comma-separated `wss://` URLs) to choose which relays are queried. Nostr relay storage is retired; see [the migration guide](./docs/interop-and-backup.md#retiring-nostr-storage) before upgrading an older deployment.

---

## License

MIT
