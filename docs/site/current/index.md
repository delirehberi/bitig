---
title: Bitig Documentation
description: Task, project, and agent orchestration for humans and AI coding agents across local Markdown files and Cloudflare Workers.
section: overview
order: 0
summary: Overview of Bitig deployments, local Markdown CLI, Model Context Protocol (MCP) tools, and major-versioned documentation.
keywords:
  - bitig
  - overview
  - mcp
  - cli
  - cloudflare
  - markdown
---

Bitig (Old Turkic for _record_ or _document_) is a task, project, and orchestration system built for humans and AI coding agents working side by side. Every project, task, checklist plan, execution checkpoint, and review gate is accessible through the web workspace, the command line, and the Model Context Protocol (MCP).

## Choosing a Deployment Mode

Bitig uses the same domain model and MCP tool surface across three ways of running it:

### Managed Bitig Cloud

Sign in with an email verification code or a Nostr identity (NIP-07), create an organisation and project, and connect Claude Code, Cursor, Codex, Antigravity, Gemini CLI, or Cline over Streamable HTTP MCP using a personal access token (`btg_...`).

### Self-Hosted Cloudflare Worker

Deploy `@bitig/worker` and `@bitig/web` to your own Cloudflare account backed by D1 (SQLite at the edge) and optional R2 object storage for task attachments.

### Local Markdown CLI

Run `bitig` locally on your machine with Node.js >= 26. Projects and tasks live as plain `.md` and `.yaml` files in XDG directories (`~/.local/share/bitig/`), and `bitig mcp` exposes the full STDIO MCP server offline with zero database setup.

## Core Capabilities

- **Ticket codes & workspace binding:** Bind any repository with a `.bitig` file (`bitig init`) and address tasks by short ticket codes like `BIT-12`.
- **Plans, checkpoints & human gates:** Track multi-step agent checklists, resume interrupted runs from saved checkpoints, and pause work cleanly with `needsHuman` or approval gates.
- **Orchestration & memory:** Coordinate parallel T3 coding sessions, run profiles, work queues, and verified project memory from [Choosing a Deployment Mode](#choosing-a-deployment-mode) onward.
