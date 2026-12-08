---
title: Bitig Documentation
description: Task, project, and agent orchestration for humans and AI coding agents across local Markdown files and Cloudflare Workers.
section: overview
order: 0
summary: Entry point for Bitig documentation, choosing between Bitig Cloud, Self-Hosted Cloudflare, and Local Markdown CLI, and navigating Getting Started, Features, Tutorials, and Reference.
keywords:
  - bitig
  - overview
  - getting-started
  - mcp
  - cli
  - cloudflare
  - markdown
  - t3
---

Bitig (Old Turkic for _record_ or _document_) is a task, project, and agent orchestration platform built for humans and AI coding assistants working side by side. Instead of scattering plans across chat transcripts and temporary `TODO.md` files, Bitig keeps every project, ticket code (`BIT-12`), checklist run plan, execution checkpoint, human review gate, and coding session in one durable record—accessible from the web workspace, the command line, and the Model Context Protocol (MCP).

## Start Here

New to Bitig? Follow the **Getting Started** guides in order or jump straight to your preferred setup:

- **[How Bitig Works](/docs/getting-started/overview)** — Architecture at a glance, storage backends, and core concepts (Organisations, Projects, Ticket Codes, Tasks, MCP, and T3 Hosts).
- **[Cloud Quickstart](/docs/getting-started/quickstart-cloud)** — Register with a one-time email code or NIP-07 Nostr key, create an organisation and project, mint a `btg_...` personal access token or `bitig_mcp_...` managed MCP token, and complete your first task.
- **[Local CLI Quickstart](/docs/getting-started/quickstart-local)** — Build `bitig` on Node.js >= 26 and pnpm 11, inspect XDG storage directories (`bitig paths`), link a repository (`.bitig`), and run the offline STDIO MCP server (`bitig mcp`).
- **[Connect Coding Agents](/docs/getting-started/connect-agents)** — Copy-ready MCP configs for Claude Code, Cursor, Codex, Antigravity, Gemini CLI, and Cline, automatic provisioning with `@bitig/cli`, and installing the `bitig-planning` skill.

## Documentation Map

Bitig's documentation is organized into four sections alongside machine-readable indexes for AI agents:

- **Getting Started** — Architectural overview, [Cloud Quickstart](/docs/getting-started/quickstart-cloud), [Local CLI Quickstart](/docs/getting-started/quickstart-local), and [Connect Coding Agents](/docs/getting-started/connect-agents).
- **Features** — Deep dives into projects, ticket codes, task checklists, human-in-the-loop gates (`needsHuman` and `pendingApproval`), sequential execution checkpoints, project memory, T3 host orchestration, umbrella batches, work queues, provider failover, webhooks, and public feedback forms.
- **Tutorials** — End-to-end recipes for multi-agent feature workflows, migrating local Markdown workspaces to Cloudflare D1 (`bitig export` / `bitig import`), orchestrating parallel child worktrees under an umbrella task, and embedding triage forms.
- **Reference** — Complete schemas and flag tables for every MCP tool, the local `bitig` CLI, the `@bitig/cli` remote provisioner, REST API endpoints, XDG file layouts, and Cloudflare Worker environment bindings.
- **LLM & Agent Feeds** — Point coding assistants or retrieval pipelines at [`/docs/llms.txt`](/docs/llms.txt) for a concise page index or [`/docs/llms-full.txt`](/docs/llms-full.txt) for the single-file Markdown reference of the current major version.

## Choosing a Deployment Mode

All three ways of running Bitig share the `@bitig/core` domain model, `.bitig` workspace linking, ticket codes, and unified `@bitig/mcp-tools` tool suite. Choose the mode that fits your team and infrastructure:

| Capability                    | Bitig Cloud                                                       | Self-Hosted Cloudflare                                            | Local Markdown CLI                                                 |
| :---------------------------- | :---------------------------------------------------------------- | :---------------------------------------------------------------- | :----------------------------------------------------------------- |
| **Best for**                  | Individual developers & teams wanting zero ops                    | Organisations running on their own Cloudflare account             | Offline, local-first, single-developer workflows                   |
| **Storage backend**           | Managed Cloudflare D1 + R2                                        | Your Cloudflare D1 (SQLite) + optional R2 bucket                  | Plain `.md`, `.yaml`, and `.json` files in `~/.local/share/bitig/` |
| **Authentication**            | 6-digit email code or NIP-07 Nostr sign-in                        | 6-digit email code (Cloudflare Email / Resend) or NIP-07 Nostr    | Local OS filesystem permissions (`0700` data dir)                  |
| **Multi-user & orgs**         | Multi-organisation (`owner`, `editor`, `viewer`)                  | Multi-organisation (`owner`, `editor`, `viewer`)                  | Single local user                                                  |
| **MCP transport**             | Streamable HTTP (`/mcp`) with `btg_...` or `bitig_mcp_...` tokens | Streamable HTTP (`/mcp`) with `btg_...` or `bitig_mcp_...` tokens | Local STDIO (`bitig mcp`)                                          |
| **T3 orchestration & queues** | Included (connect your T3 Code hosts in Settings)                 | Included (`@bitig/worker` + Durable Objects + cron)               | Core task/plan/checkpoint tools only (no remote host runtime)      |
| **Data portability**          | JSON export/import & REST API                                     | JSON export/import, D1 backups & REST API                         | Git-friendly plaintext files + `bitig export` / `bitig backup`     |

### Bitig Cloud

Use the hosted workspace when you want a browser dashboard, team organisations, real-time notifications, T3 host orchestration, and remote HTTP MCP without deploying infrastructure. Follow the [Cloud Quickstart](/docs/getting-started/quickstart-cloud) to get running in a few minutes.

### Self-Hosted Cloudflare

Deploy `@bitig/worker` and `@bitig/web` to your own Cloudflare account when you want the full multi-user web dashboard, Streamable HTTP `/mcp` endpoint, T3 host runner, provider failover, webhooks, and public feedback forms under your own domain and D1 database. Once deployed, your team and agents connect using the exact same workflow covered in the [Cloud Quickstart](/docs/getting-started/quickstart-cloud) and [Connect Coding Agents](/docs/getting-started/connect-agents).

### Local Markdown CLI

Run the local `bitig` CLI when you want zero network dependencies and human-readable Markdown files on disk. Every project is a UUIDv7 directory, every task is a `<taskId>.md` file with YAML frontmatter, and `bitig mcp` exposes the STDIO MCP server directly to local coding agents. Follow the [Local CLI Quickstart](/docs/getting-started/quickstart-local) to build and link `bitig` from source, and note that you can move projects between Local Markdown and Cloudflare D1 at any time with `bitig export` and `bitig import`.
