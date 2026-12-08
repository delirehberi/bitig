---
title: Local CLI Quickstart
description: Build the local bitig CLI on Node.js >= 26 and pnpm 11, inspect XDG storage paths, link workspaces with .bitig, and run the offline STDIO MCP server.
section: getting-started
order: 30
summary: Step-by-step guide to installing and running the local Markdown-backed bitig CLI, XDG directory layout (bitig paths), repository linking (bitig init), and local STDIO MCP (bitig mcp).
keywords:
  - quickstart
  - local
  - cli
  - markdown
  - xdg
  - bitig-paths
  - bitig-init
  - bitig-mcp
  - stdio
---

Bitig's local CLI (`bitig`, built from `apps/cli`) stores every project, task, checklist, comment, checkpoint, attachment, and webhook as plain files on disk—no database daemon, no account, and no network connection required. It also embeds a full STDIO Model Context Protocol server (`bitig mcp`) for local AI coding assistants.

## 1. Prerequisites

Before building from source, make sure your machine has:

- **Node.js >= 26** — Pinned to `26` in `.nvmrc` at the repository root. All `Makefile` targets automatically load `.nvmrc` via `nvm` when `~/.nvm/nvm.sh` is installed.
- **pnpm 11** — The workspace pins `pnpm@11.7.0` in `package.json` (`corepack enable` activates the exact version automatically).

Verify your versions:

```bash
node --version   # v26.x.x
pnpm --version   # 11.x.x
```

## 2. Build & Install the Local CLI (`bitig`)

Clone the monorepo, install dependencies from the frozen lockfile, and build all workspace packages:

```bash
git clone https://github.com/delirehberi/bitig.git
cd bitig
make install
make build
```

`make build` bundles the standalone CLI executable at `apps/cli/dist/bitig.js`. Link it globally under Node 26 so `bitig` is available in every directory (and visible to MCP clients):

```bash
cd apps/cli && pnpm link --global
```

> Prefer not to link globally? Add `apps/cli/dist` to your `PATH`, point MCP configs directly to `/absolute/path/to/bitig/apps/cli/dist/bitig.js`, or run commands from the repository root with `make cli ARGS="paths"`.

Verify the binary:

```bash
bitig --version
bitig --help
```

## 3. XDG Directories & Storage Layout (`bitig paths`)

Bitig follows the **XDG Base Directory Specification** so data, configuration, and runtime locks stay cleanly separated. Inspect the resolved paths and their active sources on your machine:

```bash
bitig paths
bitig paths --json
```

Example output:

```text
Data directory:  /home/you/.local/share/bitig (source: default)
Config file:     /home/you/.config/bitig/config.yaml (source: default)
Lock file:       /run/user/1000/bitig/9c8b7a6f5e4d3c2b.lock
```

### Path Resolution & Override Priority

Every `bitig` subcommand accepts global `--data-dir <path>`, `--config <path>`, and `-q, --quiet` flags:

| Target             | Default XDG Location                                                 | Precedence (Highest → Lowest)                                                       |
| :----------------- | :------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| **Data Directory** | `~/.local/share/bitig/` (`$XDG_DATA_HOME/bitig`)                     | `--data-dir <path>` > `$BITIG_DATA_DIR` > `data_dir` in `config.yaml` > XDG default |
| **Config File**    | `~/.config/bitig/config.yaml` (`$XDG_CONFIG_HOME/bitig/config.yaml`) | `--config <path>` > `$BITIG_CONFIG` > XDG default                                   |
| **Runtime Lock**   | `/run/user/<uid>/bitig/<hash>.lock` (`$XDG_RUNTIME_DIR/bitig/`)      | Falls back to `<dataDir>/.bitig.lock` when `$XDG_RUNTIME_DIR` is unset              |

To set a permanent custom data directory (such as a Git-synced folder), create `~/.config/bitig/config.yaml` (strictly validated; unknown keys are rejected):

```yaml
data_dir: ~/notes/bitig-data
```

> When using the default XDG data path, Bitig creates `~/.local/share/bitig` automatically (`0700`). When pointing to a custom `--data-dir`, `$BITIG_DATA_DIR`, or `config.yaml` path that does not exist yet, run `bitig init`, `bitig import`, or `bitig restore` once to initialize it.

### Files on Disk

Inside the data directory, paths are identity—every folder and entity filename is a lowercase UUIDv7, and non-UUIDv7 entries (like `.git`) are ignored:

```text
~/.local/share/bitig/
  └── 019253ec-5a1e-7230-a89e-0123456789ab/          # <projectId>
      ├── _project.yaml                              # name, key, kind, description, resources
      ├── _webhooks/
      │   └── 019253ec-6b2f-7310-8a1b-0123456789cd.yaml
      ├── 019253ec-7c30-7420-9b2c-0123456789ef.md    # <taskId>.md (YAML frontmatter + Markdown body)
      ├── 019253ec-7c30-7420-9b2c-0123456789ef.comments/
      ├── 019253ec-7c30-7420-9b2c-0123456789ef.checkpoints/
      └── 019253ec-7c30-7420-9b2c-0123456789ef.files/
```

## 4. Workspace Auto-Linking (`bitig init` & `.bitig`)

Change into any repository you work on and bind it to a Bitig project. You can either let `bitig init` create a new project in one step, or create a project with an explicit ticket prefix (`--key`) first and link to it:

```bash
# Option A: Create a project with a custom ticket key (e.g. APP -> APP-1) and link it
bitig projects create "My Application" --key APP --kind open_source --description "Core web app"
bitig projects list
bitig init --project <project-uuidv7>

# Option B: Create a project and write ./.bitig in one command (defaults to current folder name)
bitig init --name "My Application"
```

`bitig init` writes a `.bitig` file in the current directory (pass `--force` to overwrite an existing `.bitig` file):

```yaml
project_id: 019253ec-5a1e-7230-a89e-0123456789ab
```

Whenever you run `bitig tasks ...` from that repository—or any subdirectory inside it—Bitig walks upward (stopping at `$HOME`) to discover `.bitig` and targets the linked project automatically:

```bash
# Add a task to the linked workspace project
bitig tasks add "Set up CI pipeline" --priority high --labels "infra,ci" --description "Run make check on PRs"

# Add and check off subtasks (1-based positions)
bitig tasks item add APP-1 "Add GitHub Actions workflow"
bitig tasks item add APP-1 "Enable branch protection"
bitig tasks item check APP-1 1

# Inspect, update status, leave a comment, and mark done by ticket code
bitig tasks show APP-1
bitig tasks update APP-1 --status in_progress
bitig tasks comment add APP-1 "Workflow passing on Node 26"
bitig tasks done APP-1
bitig tasks list
```

Every `bitig` read/write command outputs human-friendly tables in an interactive terminal, tab-separated rows when piped, or structured JSON when passed `--json`.

## 5. Run the Local STDIO MCP Server (`bitig mcp`)

Start the STDIO MCP server with:

```bash
bitig mcp
```

(Or `make mcp` from a Bitig monorepo checkout.)

How `bitig mcp` works:

- Speaks MCP JSON-RPC exclusively over `stdin` and `stdout`, routing all diagnostic startup/shutdown logs to `stderr` so protocol framing is never polluted.
- Honors the same global `--data-dir <path>` and `--config <path>` flags (plus `$BITIG_DATA_DIR` and `$BITIG_CONFIG`) as the rest of the CLI.
- Coordinates concurrent writes with `FileLock`, so your terminal `bitig` commands and multiple AI agent sessions can safely read and write the same Markdown directory at the same time.

Add `bitig mcp` to any MCP-compatible coding assistant under `mcpServers`:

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

To target a specific task directory for one workspace or agent profile, pass `--data-dir`:

```json
{
  "mcpServers": {
    "bitig": {
      "command": "bitig",
      "args": ["mcp", "--data-dir", "/path/to/custom/bitig-data"]
    }
  }
}
```

> **Note on cloud-only tools:** Local STDIO MCP exposes all project, task, plan (`set_plan`, `set_plan_step`), checkpoint (`save_checkpoint`, `resume_from_checkpoint`), comment, attachment, and webhook tools. Remote T3 host orchestration, AI run-profile suggestion, and cross-project work-queue tools require a Cloudflare Worker `/mcp` deployment; see [How Bitig Works](/docs/getting-started/overview).

### Moving Between Local Markdown and Cloud

Ready to move a local project into a Self-Hosted Cloudflare or Bitig Cloud workspace later (or keep offline JSON snapshots)? Use the built-in bundle commands:

```bash
bitig export <projectId> --file my-project.json
bitig import my-project.json

bitig backup --file bitig-full-backup.json
bitig restore bitig-full-backup.json
```

## Next Steps

- Wire up Claude Code, Cursor, Codex, Antigravity, Gemini CLI, or Cline and install the `bitig-planning` skill in [Connect Coding Agents](/docs/getting-started/connect-agents).
- Compare local storage with multi-user Cloudflare workspaces in [How Bitig Works](/docs/getting-started/overview) or try the [Cloud Quickstart](/docs/getting-started/quickstart-cloud).
