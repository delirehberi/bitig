---
title: Connect Your Agents
description: Copy-ready MCP setup for Claude Code, Cursor, Codex, Antigravity, Gemini CLI, and Cline, automatic setup with @bitig/cli, and installing the bundled bitig-planning skill.
section: getting-started
order: 40
summary: Configure Bitig's MCP server in each supported coding agent, provision agents and skills automatically with @bitig/cli, and install the bitig-planning skill.
keywords:
  - mcp
  - claude-code
  - cursor
  - codex
  - antigravity
  - gemini-cli
  - cline
  - bitig-cli
  - bitig-planning
  - skill
---

Bitig exposes its tools over two Model Context Protocol transports:

- **Remote (Streamable HTTP)** at `/mcp` on a Bitig Cloud or self-hosted Cloudflare deployment, authenticated with a personal access token (`btg_...`) or a managed MCP token.
- **Local (STDIO)** via `bitig mcp` from the local CLI, reading the Markdown store on disk. See [Local CLI Quickstart](/docs/getting-started/quickstart-local) for building it.

Pick the transport that matches where your tasks live. Both expose the same tool set.

## Before You Start

Have one of the following ready:

- A **personal access token** (`btg_...`) from the dashboard, under **Settings → Sessions & API Tokens** (`/settings/security`). See [Quickstart: Cloud](/docs/getting-started/quickstart-cloud).
- A **managed MCP token** (`bitig_mcp_...`) if your organisation issued one to you.
- The `bitig` binary on your `PATH` for local STDIO use.

Remote examples below use `https://bitig.emre.xyz/mcp` for Bitig Cloud. Replace it with your own Worker URL for a self-hosted deployment, and replace `<your-token>` with your token. Personal access tokens also need the `X-Bitig-Org: <org-slug>` header when you work across organisations.

Never commit tokens to a repository. Prefer environment variables or your agent's secret store.

## Claude Code

Add the remote server with the Claude Code CLI:

```bash
claude mcp add --transport http bitig https://bitig.emre.xyz/mcp \
  --header "Authorization: Bearer <your-token>" \
  --header "X-Bitig-Org: <org-slug>"
```

For the local STDIO server:

```bash
claude mcp add bitig -- bitig mcp
```

Run `/mcp` inside Claude Code to confirm the server is connected.

## Cursor

Add the server to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per project):

```json
{
  "mcpServers": {
    "bitig": {
      "url": "https://bitig.emre.xyz/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>",
        "X-Bitig-Org": "<org-slug>"
      }
    }
  }
}
```

For local STDIO, use `"command": "bitig"` with `"args": ["mcp"]` instead of `url` and `headers`.

## Codex

Codex reads `~/.codex/config.toml`. Keep the token in an environment variable rather than in the file:

```toml
[mcp_servers.bitig]
url = "https://bitig.emre.xyz/mcp"
bearer_token_env_var = "BITIG_API_KEY"
http_headers = { "X-Bitig-Org" = "<org-slug>" }
```

Export the token before launching Codex: `export BITIG_API_KEY=<your-token>`.

For local STDIO:

```toml
[mcp_servers.bitig]
command = "bitig"
args = ["mcp"]
```

## Antigravity

Add the server to Antigravity's MCP configuration (`mcp_config.json` in its settings):

```json
{
  "mcpServers": {
    "bitig": {
      "serverUrl": "https://bitig.emre.xyz/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>",
        "X-Bitig-Org": "<org-slug>"
      }
    }
  }
}
```

For local STDIO, use `"command": "bitig"` with `"args": ["mcp"]`.

## Gemini CLI

Add the server to `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "bitig": {
      "httpUrl": "https://bitig.emre.xyz/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>",
        "X-Bitig-Org": "<org-slug>"
      }
    }
  }
}
```

For local STDIO, use `"command": "bitig"` with `"args": ["mcp"]`.

## Cline

Open Cline's **MCP Servers** panel, choose **Configure MCP Servers**, and add the entry to `cline_mcp_settings.json`:

```json
{
  "mcpServers": {
    "bitig": {
      "url": "https://bitig.emre.xyz/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>",
        "X-Bitig-Org": "<org-slug>"
      },
      "disabled": false
    }
  }
}
```

For local STDIO, use `"command": "bitig"` with `"args": ["mcp"]` and `"disabled": false`.

## Automatic Setup with `@bitig/cli`

`@bitig/cli` detects supported agents on your machine, writes their MCP entries, and installs the bundled `bitig-planning` skill for each one. It is built from `packages/cli` and runs as:

```bash
node packages/cli/dist/index.js connect --url https://bitig.emre.xyz/mcp --token <your-token>
```

The token can also come from `BITIG_API_KEY`. Add `--yes` for headless mode, which configures every detected agent without prompting.

| Command      | Purpose                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `connect`    | Verify the token, write MCP entries, and install skills. Supports `--url`, `--token`, and `--yes`.     |
| `status`     | Check the connection and list configured agents and skills. Supports `--url`, `--token`, and `--json`. |
| `disconnect` | Remove the Bitig MCP entry and skill files from every agent config. Supports `--yes`.                  |

Agents provisioned automatically: Claude Code, OpenAI Codex CLI, OpenCode, Cursor, Windsurf, and Gemini CLI. For Antigravity and Cline, use the manual configuration above.

`connect` backs up each agent config before changing it, and `disconnect` only removes Bitig's own entries.

## Install the `bitig-planning` Skill

The `bitig-planning` skill tells agents to record plans, roadmaps, and review findings as Bitig tasks instead of Markdown files such as `TODO.md`. The source lives in `skills/bitig-planning/SKILL.md` in the repository.

`@bitig/cli connect` installs it automatically. To confirm it is present, run:

```bash
node packages/cli/dist/index.js status
```

For a manual install, copy the skill folder into the agent's skills directory. For Claude Code that is `~/.claude/skills/bitig-planning/`; for Codex it is `~/.codex/skills/bitig-planning/`; for Gemini CLI it is `~/.gemini/skills/bitig-planning/`.

## Verify the Connection

Ask your agent to call `list_projects`. It should return the projects in your organisation, or an empty list for a new account. If the call fails:

- **401 or 403:** the token is wrong, expired, or belongs to a different organisation. Recheck the token and the `X-Bitig-Org` header.
- **Server not found:** restart the agent after editing its config, then run its MCP status command.
- **`bitig: command not found` (STDIO):** the CLI is not on your `PATH`. Follow the link step in [Local CLI Quickstart](/docs/getting-started/quickstart-local).

## Next Steps

- Bind a repository to a project with a `.bitig` file. See [Quickstart: Cloud](/docs/getting-started/quickstart-cloud#bind-your-repository-bitig).
- Read the [overview](/docs/getting-started/overview) to see how Organisations, Projects, and Tasks fit together.
