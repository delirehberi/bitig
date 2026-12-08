---
title: Cloud Quickstart
description: Register with an email code or Nostr key, create an organisation and project, issue a btg_ or bitig_mcp_ token, connect an agent, and complete your first task.
section: getting-started
order: 20
summary: Step-by-step quickstart for Managed Bitig Cloud and Self-Hosted Cloudflare deployments—covering sign-in, organisations, projects, MCP tokens, agent setup, and task approval/completion.
keywords:
  - quickstart
  - cloud
  - cloudflare
  - email-code
  - nostr
  - nip-07
  - personal-access-token
  - mcp-tokens
---

This guide walks you from a fresh account to your first agent-completed ticket on **Managed Bitig Cloud** (`https://bitig.emre.xyz`) or a **Self-Hosted Cloudflare** deployment (`https://your-bitig.example`). Every step uses the exact same routes, token formats, and MCP tools in both environments.

## 1. Register or Sign In

Bitig supports passwordless authentication via 6-digit one-time email verification codes and Nostr browser extensions (NIP-07).

### Option A: One-Time Email Verification Code

1. Open `/register` on your Bitig workspace (for example, `https://bitig.emre.xyz/register`).
2. Enter your **Email**, **Username**, **Display name**, and an optional **Organisation name** (you can also create or join an organisation during onboarding).
3. Click **Send verification code**, check your inbox for the 6-digit code, enter it, and click **Complete registration**.

When returning later, open `/login`, enter your **Email**, click **Send sign-in code**, and submit the 6-digit code with **Verify & sign in**.

### Option B: Nostr Identity (NIP-07)

1. Install and unlock a NIP-07 browser signer extension (such as Alby or nos2x).
2. Open `/login` and click **Sign in with Nostr**.
3. Approve the single-use login challenge signature in your extension.

First-time Nostr keys register an account automatically and populate empty profile fields (display name, avatar, and verified NIP-05 identifier) from Nostr relays. You can re-sync those fields anytime from `/settings/profile` using **Fetch my profile from Nostr**.

## 2. Create an Organisation & Project

### Create or Join an Organisation

Every project, task, token, and T3 host connection in Cloudflare mode belongs to an organisation.

- If you entered an **Organisation name** during `/register`, Bitig creates it automatically and signs you in as its `owner`.
- Otherwise, onboarding prompts you with **Create your first organisation**: enter an **Organisation name** (for example, `Acme Engineering`) and an optional **URL slug** (`acme-engineering`), then click **Create organisation & continue**.
- Joining an existing team instead? Paste your invite token under **or have an invite token?** and click **Join**.

### Create Your First Project

1. Navigate to **Projects** (`/projects`) from the workspace sidebar and open the new project dialog.
2. Fill in the project details:
   - **Name:** `Acme API`
   - **Key:** `ACME` (2–10 uppercase characters starting with a letter; derived from the name if omitted). Tasks in this project will receive sequential ticket codes `ACME-1`, `ACME-2`, and so on.
   - **Kind:** Choose `paid`, `hobby`, `open_source`, `personal`, or `internal`.
   - **Description** _(optional)_: Short summary of the repository or initiative.
   - **Folder on T3 host** _(optional)_: Shown to the organisation `owner` when a T3 Code host is connected in **Settings → T3 Code**.
3. Save the project. Copy its project key (`ACME`) or UUIDv7 `id`—you can use either when addressing the project over MCP.

## 3. Issue an Access Token

To connect a coding assistant to your workspace's Streamable HTTP endpoint (`/mcp`), create either a **Personal Access Token** or a **Managed MCP Token**. In both cases, Bitig reveals the plaintext secret **only once** and stores only a SHA-256 digest.

### Option A: Personal Access Token (`btg_...`) — Recommended

Personal access tokens act on your behalf across `/mcp` and `/api/*`, inheriting your live membership role (`owner`, `editor`, or `viewer`) in the selected organisation:

1. Open **Sessions & API Tokens** (`/settings/security`).
2. Under **Personal Access Tokens**, enter a **Token name** (for example, `Claude Code MCP`) and choose your **Organisation**.
3. Click **Generate token** and copy the `btg_...` value immediately.

Send personal access tokens in the HTTP header:

```http
Authorization: Bearer btg_<your_token>
```

> When calling REST endpoints (`/api/*`) directly with a `btg_...` token, also include `X-Bitig-Org: <org-slug>`. On `/mcp`, Bitig scopes the session automatically from the token's organisation.

### Option B: Managed MCP Token (`bitig_mcp_...`)

Managed MCP tokens are dedicated client credentials for `/mcp` (up to 100 active tokens per organisation, scoped with `owner` workspace access on `/mcp` while blocked from managing credentials):

1. Open **Settings → MCP Tokens** (`/settings`).
2. Under **Create MCP token**, enter a **Client name** (for example, `Cursor on workstation`).
3. Choose **Authentication**:
   - **Bearer header (recommended):** Send `Authorization: Bearer bitig_mcp_...` to `/mcp`.
   - **URL query token:** Connect to `/mcp?token=bitig_mcp_...` without an `Authorization` header (use only for MCP clients that do not support custom headers).
4. Set an optional **Expires at** date and time, click **Generate token**, and copy the `bitig_mcp_...` secret before dismissing.

## 4. Connect Your First Coding Agent

The fastest way to configure local coding assistants and install Bitig's agent skill is the `@bitig/cli` provisioner (or configure any client manually—see [Connect Coding Agents](/docs/getting-started/connect-agents) for Claude Code, Cursor, Codex, Antigravity, Gemini CLI, and Cline):

```bash
# Against Managed Bitig Cloud (defaults to https://bitig.emre.xyz/mcp)
npx @bitig/cli connect --token btg_<your_token>

# Against a Self-Hosted Cloudflare Worker
npx @bitig/cli connect --url https://your-bitig.example/mcp --token btg_<your_token>
```

Or add the remote HTTP server directly in Claude Code:

```bash
claude mcp add --transport http --scope user bitig https://bitig.emre.xyz/mcp \
  --header "Authorization: Bearer btg_<your_token>"
```

### Bind Your Repository (`.bitig`)

Inside the repository you plan to work on, save a `.bitig` file at the workspace root with your project's UUIDv7 (or ask your connected agent to resolve the project—the `bitig-planning` skill looks up `list_projects` and writes `.bitig` for you):

```yaml
project_id: 019253ec-5a1e-7230-a89e-0123456789ab
```

Once `.bitig` exists, agents automatically target `ACME` without asking which project you mean.

## 5. Create, Approve, and Complete a Task

1. **Create a task from your agent:** Prompt your coding assistant:

   > _"Add a medium-priority task in ACME titled 'Add /health smoke test' with a 2-step checklist, and summarize its ticket code."_

   Your agent calls `add_task`, creating **`ACME-1`** in status `todo`.

2. **Approve the task in the web workspace:** Tasks created by agents over MCP (or by incoming webhooks) start with **`pendingApproval: true`** so humans stay in control of the backlog. Open **Tasks** (`/tasks?awaiting=approval` or click `ACME-1` in `/tasks`) and approve the task.
3. **Execute and complete the task:** Prompt your assistant:

   > _"Pick up ACME-1, run through its checklist, record verification, and complete the task."_

   Behind the scenes, the agent:
   - Calls `get_task({ id: "ACME-1" })` (or `next_task({ projectId: "ACME" })`) to verify all approval, dependency, and `needsHuman` gates are clear.
   - Moves the task to `in_progress` with `update_task({ id: "ACME-1", status: "in_progress" })`.
   - Tracks checklist progress (`set_plan_step`), saves milestones (`save_checkpoint`), and posts findings (`add_comment`).
   - Marks the task finished with `complete_task({ id: "ACME-1" })`.

Watch `/tasks` in your browser—the board, checklist progress, and timeline update in real time without refreshing.

## Next Steps

- Configure additional editors and install the `bitig-planning` skill in [Connect Coding Agents](/docs/getting-started/connect-agents).
- Want an offline local Markdown setup alongside or instead of Cloud? Read the [Local CLI Quickstart](/docs/getting-started/quickstart-local).
- Review how organisations, checkpoints, and T3 hosts fit together in [How Bitig Works](/docs/getting-started/overview).
