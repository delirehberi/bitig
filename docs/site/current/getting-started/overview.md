---
title: How Bitig Works
description: Understand Bitig's storage-agnostic architecture, deployment modes, and core domain concepts from organisations and ticket codes to MCP and T3 hosts.
section: getting-started
order: 10
summary: Architectural overview comparing Managed Cloud, Self-Hosted Cloudflare D1, and Local Markdown storage alongside Bitig's core concepts (Organisations, Projects, Ticket Codes, Tasks, MCP, and T3 Hosts).
keywords:
  - architecture
  - overview
  - concepts
  - organisations
  - projects
  - ticket-codes
  - tasks
  - mcp
  - t3-hosts
---

Bitig gives humans and AI coding agents a single, structured source of truth for software projects. Whether you manage work from the browser dashboard, a terminal, or an MCP-connected coding assistant, every client reads and writes through the same domain rules, review gates, and audit trail.

## Architecture at a Glance

At the center of Bitig is `@bitig/core`, an environment-neutral TypeScript domain package with zero Node.js, browser DOM, or Cloudflare runtime dependencies. All storage engines implement the `StorageProvider` contract and pass the same contract test suite:

```
┌──────────────────────┐   ┌──────────────────────┐   ┌──────────────────────┐
│    Web Workspace     │   │   AI Coding Agents   │   │    Local Terminal    │
│     (@bitig/web)     │   │  (Claude, Cursor…)   │   │      (bitig CLI)     │
└──────────┬───────────┘   └──────────┬───────────┘   └──────────┬───────────┘
           │ REST (/api/*)            │ MCP (/mcp or STDIO)      │ Direct FS
           ▼                          ▼                          ▼
┌─────────────────────────────────────────────────┐   ┌──────────────────────┐
│         Cloudflare Worker (@bitig/worker)       │   │   MarkdownStorage    │
│   D1Storage + R2 + Durable Objects + T3 Runner  │   │ ~/.local/share/bitig │
└─────────────────────────────────────────────────┘   └──────────────────────┘
```

### Three Ways to Run Bitig

1. **Managed Bitig Cloud (`https://bitig.emre.xyz`):** Hosted multi-tenant workspace backed by Cloudflare Workers, D1, R2, and Durable Objects. Sign in with a one-time email verification code or a Nostr extension (NIP-07), create an organisation, and connect your agents over Streamable HTTP (`/mcp`). See the [Cloud Quickstart](/docs/getting-started/quickstart-cloud).
2. **Self-Hosted Cloudflare (`D1`):** The exact same `@bitig/worker` and `@bitig/web` stack deployed to your own Cloudflare account. Relational data lives in Cloudflare D1 (SQLite at the edge via Drizzle ORM), binary attachments optionally spill to an R2 bucket (`ATTACHMENTS`), and Durable Objects handle real-time WebSocket broadcasts (`RealtimeHub`) and single-use Nostr login challenges (`LoginChallenge`).
3. **Local Markdown CLI (`bitig`):** Offline, single-user storage (`@bitig/storage-markdown`) on Node.js >= 26. Projects and tasks live as plain `.md`, `.yaml`, and `.json` files under XDG directories (`~/.local/share/bitig/`), coordinated by file locks with zero database processes. Run `bitig mcp` to expose the STDIO MCP server locally. See the [Local CLI Quickstart](/docs/getting-started/quickstart-local).

Because both local Markdown and Cloudflare D1 implement `StorageProvider`, projects and full workspaces move cleanly between backends via JSON bundles (`bitig export`, `bitig import`, `bitig backup`, and `bitig restore`).

## Core Concepts

### Organisations

In Cloudflare mode (Managed Cloud and Self-Hosted D1), every project, task, comment, checkpoint, attachment, webhook, feedback form, T3 host connection, and work queue belongs to an **organisation**:

- **`owner`** — Full administrative control: manages members and invitations, creates/imports/deletes projects, connects T3 Code hosts, maps host folders, and configures model run levels and provider failover.
- **`editor`** — Creates and updates tasks, plans, checkpoints, comments, and attachments, and runs tasks or conversations on mapped T3 projects.
- **`viewer`** — Read-only access to projects, tasks, timelines, and personal notifications.

REST clients scope requests to an organisation with the `X-Bitig-Org: <slug>` header, while personal access tokens (`btg_...`) and managed MCP credentials (`bitig_mcp_...`) are bound directly to their target organisation. (In Local Markdown CLI mode, storage is single-user on disk and no organisation header is needed.)

### Projects & Workspace Linking (`.bitig`)

Every task belongs to a **project**. A project records:

- **`name` & `description`** — Human-readable title and summary.
- **`kind`** — One of `paid`, `hobby` (default), `open_source`, `personal`, or `internal`.
- **`key`** — Uppercase 2–10 character prefix starting with a letter (for example, `BIT`), unique per organisation and derived automatically from the project name when omitted.
- **`resources`** — External links typed as `repository`, `issue_tracker`, `design`, `documentation`, or `other`.
- **`archived`** — Hides completed or inactive projects from active work selection (`next_task`).

To avoid passing project IDs on every command or tool call, bind a Git repository by placing a `.bitig` YAML file at the workspace root (created automatically by `bitig init` or written from `create_project`'s `bitig_file_content`):

```yaml
project_id: 019253ec-5a1e-7230-a89e-0123456789ab
```

Both the `bitig` CLI (walking upward from your current working directory to `$HOME`) and MCP-connected coding agents read `.bitig` to target the workspace's project automatically.

### Ticket Codes

Every task receives a sequential integer `number` inside its project. Combined with the project's `key`, this forms a short **ticket code** such as `BIT-12` or `DOCS-4`:

- Every CLI command and MCP tool accepts a ticket code (`BIT-12`, case-insensitive on the CLI) anywhere a task UUIDv7 is accepted, and a project key (`BIT`) anywhere `projectId` is accepted.
- Writing `#BIT-12` inside a task description, checklist item, or comment creates a bidirectional cross-reference (`mentions` and `mentionedIn` on `get_task`).
- Numbers are never reused while their task exists. Moving a task to another project assigns the next number in the destination project, and changing a project's `key` renames all ticket codes in that project. Older projects created before ticket codes can be numbered once with `bitig tasks backfill-codes` (or MCP `backfill_ticket_codes`).

### Tasks, Plans, Gates & Checkpoints

A **task** is an actionable unit of work with status (`todo`, `in_progress`, `done`, `archived`), priority (`trivial`, `low`, `medium`, `high`, `urgent`), optional `dueDate` (`YYYY-MM-DD`), `labels`, sort `order`, file `attachments`, and a chronological `comments` thread (`human` or `agent`).

Beyond basic tracking, tasks carry structured agent execution state:

- **Hierarchy & Dependencies:** `parentId` models explicit parent-child containment (umbrella tasks and their child tasks within the same project), while `dependsOn` models ordering prerequisites. A task with unfinished dependencies reports `blockedBy` and cannot be moved to `in_progress` or `done` by an agent until those prerequisites finish.
- **Checklist Run Plans & Checks:** Agents write ordered execution steps to the task's `checklist` (`set_plan`) and update 1-based step status (`todo`, `doing`, `done`, `skipped`) via `set_plan_step`. Final verification results (such as `make check`) are recorded on the run timeline with `report_checks`.
- **Human-in-the-Loop Gates:**
  - `pendingApproval`: Tasks created by agents over MCP (`add_task`) or by incoming webhooks enter Backlog with `pendingApproval: true` until a person approves them. During a run, `request_approval` pauses before gated actions.
  - `needsHuman`: Agents set `needsHuman` with a concrete question or blocker whenever they need a person's decision, credentials, or review, and stop cleanly until resolved.
- **Execution Checkpoints:** `save_checkpoint` stores one deterministic snapshot per `(taskId, stepIndex)` (`summary`, `modifiedArtifacts`, `decisionsMade`, `nextStepInstructions`), and `resume_from_checkpoint` returns the highest `stepIndex` alongside live approval, dependency, and `needsHuman` gates so interrupted sessions resume without losing context.

### Model Context Protocol (MCP)

Bitig exposes its unified tool suite (`@bitig/mcp-tools`) over two MCP transports:

- **Streamable HTTP (`/mcp`)** on Managed Cloud and Self-Hosted Cloudflare Workers, authenticated via per-user personal access tokens (`Authorization: Bearer btg_...`), managed MCP tokens (`bitig_mcp_...`), or URL query tokens (`/mcp?token=...`) for clients that cannot send custom headers.
- **Local STDIO (`bitig mcp`)** from the local CLI, reading and writing `MarkdownStorage` directly on disk.

Pair the MCP server with the bundled `bitig-planning` skill so coding assistants record roadmaps, audits, and review findings as structured Bitig tasks instead of ad-hoc Markdown files. See [Connect Coding Agents](/docs/getting-started/connect-agents) for setup instructions.

### T3 Hosts & Orchestration

In Cloudflare mode, Bitig integrates with **T3 Code** hosts (`AgentRuntime`) to launch, monitor, and recover autonomous coding sessions directly against your repositories:

- **Host Connections & Folder Mappings:** Organisation owners connect one or more T3 hosts (`user` hosts defaulting to `~/www` or `container` hosts defaulting to `/var/www`) via OAuth in **Settings → T3 Code**, and map each Bitig project to its repository folder (`workspaceRoot`).
- **Run Profiles & Parallel Umbrella Batches:** Tasks carry a `runProfile` (`level` such as `cheap`, `standard`, or `strong`, touched file globs `touches`, and `parallelSafe`). Umbrella tasks launch non-overlapping, unblocked child tasks concurrently in isolated Git worktrees via `start_ready_children`, track branch and diff stats via `report_t3_git_metadata`, and record merges with `report_child_merge`.
- **Work Queues & Provider Failover:** Cross-project work queues plan and dispatch waves respecting each host's parallel run cap (`max_parallel_runs`), while automatic provider failover switches limited or degraded providers across confirmed equivalent model levels (defaulting to Claude → OpenAI → Gemini/Antigravity) without losing worktree state.

## Next Steps

- Start in the browser with the [Cloud Quickstart](/docs/getting-started/quickstart-cloud).
- Prefer local plaintext files? Follow the [Local CLI Quickstart](/docs/getting-started/quickstart-local).
- Ready to wire up your editor or terminal assistant? Jump to [Connect Coding Agents](/docs/getting-started/connect-agents).
