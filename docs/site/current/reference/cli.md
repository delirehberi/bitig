---
title: CLI Reference
description: Command reference for the local bitig CLI and the @bitig/cli MCP provisioner, including XDG paths, environment variables, and config.yaml.
section: reference
order: 20
summary: Complete command, option, and configuration reference for the local bitig CLI (Markdown storage) and @bitig/cli (remote MCP connection).
keywords:
  - cli
  - bitig
  - commands
  - xdg
  - config
  - mcp
---

Bitig ships two command-line tools:

- **`bitig`** (`@bitig/cli-local`) runs against local Markdown storage and also starts the STDIO MCP server.
- **`@bitig/cli`** connects AI agents to a remote Bitig MCP endpoint (`connect`, `status`, `disconnect`).

## Global Options

These options apply to every `bitig` command:

| Option              | Description                                                       |
| :------------------ | :---------------------------------------------------------------- |
| `--data-dir <path>` | Data directory. Overrides `BITIG_DATA_DIR` and `config.yaml`.     |
| `--config <path>`   | Configuration file. Overrides `BITIG_CONFIG` and the XDG default. |
| `-q, --quiet`       | Suppress non-essential output.                                    |
| `-V, --version`     | Print the CLI version.                                            |

## Local Commands (`bitig`)

### Paths and workspace setup

- `bitig paths [--json]` prints the resolved config file, data directory, and lock file, and where each value came from.
- `bitig init [-n, --name <name>] [-p, --project <id>] [-f, --force] [--json]` writes a `.bitig` file in the current directory. It creates a project named `--name`, or links the existing project `--project`. `--force` overwrites an existing `.bitig`.

### Projects

- `bitig projects list [--json]`
- `bitig projects show <id> [--json]`
- `bitig projects create <name> [-d, --description <desc>] [-k, --kind <kind>] [--key <key>] [--json]`. `--key` sets the prefix for ticket codes such as `BIT-12`; it is derived from the name when omitted.
- `bitig projects update <id> [-n, --name] [-d, --description] [-k, --kind] [--key <key>] [--json]`. Changing `--key` changes every task's code in that project.
- `bitig projects delete <id> [--json]`
- `bitig projects link add <projectId> <url> [-l, --label <label>] [-t, --type <type>]` adds an outside resource link (type defaults to `other`).
- `bitig projects link edit <projectId> <position> [-u, --url] [-l, --label] [-t, --type]`
- `bitig projects link remove <projectId> <position> [--json]`

### Tasks

Pass `-p, --project <id>` (ID or key) to any task command outside a linked workspace. Inside a directory with a `.bitig` file, the linked project is used by default.

- `bitig tasks list [-p, --project <id>] [--needs-human] [--awaiting-approval] [--json]`
- `bitig tasks show <id> [--json]` accepts a UUIDv7 or a ticket code.
- `bitig tasks add <title> [-p, --project <id>] [-d, --description <desc>] [-e, --edit] [-s, --status <status>] [--priority <priority>] [--due <YYYY-MM-DD>] [--labels <a,b>] [--order <num>] [--needs-human <reason>] [--depends-on <ids>] [--json]`. Use `-d -` to read the description from stdin.
- `bitig tasks update <id> [-t, --title] [-p, --project <id>] [-d, --description] [-e, --edit] [-s, --status] [--priority] [--due] [--labels] [--order] [--needs-human <reason>] [--clear-needs-human] [--depends-on <ids>] [--clear-depends-on] [--override-blocked] [--json]`. `--project` moves the task and gives it a new code in the target project.
- `bitig tasks approve <id> [--json]` approves a task that an agent or webhook created and that waits for approval.
- `bitig tasks done <id> [--override-blocked] [--json]` marks a task done. It is refused while the task still waits on unfinished dependencies unless `--override-blocked` is passed.
- `bitig tasks delete <id> [--json]`
- `bitig tasks backfill-codes [--json]` assigns ticket codes to tasks that predate codes.

### Checklist items

Checklist entries are the task's subtasks. Positions are 1-based.

- `bitig tasks item add <taskId> <text> [--json]`
- `bitig tasks item check <taskId> <position> [--json]`
- `bitig tasks item uncheck <taskId> <position> [--json]`
- `bitig tasks item rename <taskId> <position> <text> [--json]`
- `bitig tasks item move <taskId> <from> <to> [--json]`
- `bitig tasks item remove <taskId> <position> [--json]`

### Comments

- `bitig tasks comment add <taskId> [text] [-e, --edit] [--author <name>] [--agent] [--json]`. Omit `text` and pass `-e` to compose in an editor. `--agent` marks the comment as written by an agent.
- `bitig tasks comment list <taskId> [--json]`
- `bitig tasks comment delete <commentId> [--json]`

### Import, export, and backup

- `bitig export <projectId> [-f, --file <path>]` writes one project as pretty-printed JSON to a file or stdout.
- `bitig import <file>` imports a JSON file produced by `export`.
- `bitig backup [-f, --file <path>]` writes a full backup as pretty-printed JSON to a file or stdout.
- `bitig restore <file>` restores a JSON backup file.

### MCP server

- `bitig mcp` starts the STDIO MCP server. It reads and writes JSON-RPC on stdin and stdout, needs no network access or token, and exposes the same tools as the remote `/mcp` endpoint for the local storage backend. See the [MCP Tools Reference](/docs/reference/mcp-tools) for the tool list and availability.

## Remote Provisioning (`@bitig/cli`)

`@bitig/cli` configures MCP clients to use a Bitig deployment.

- `connect [--token <token>] [--url <url>] [-y, --yes]` stores the MCP endpoint and token, then configures each detected agent. The token can also come from `BITIG_API_KEY`. `--yes` runs headless and configures all detected agents without prompts.
- `status [--token <token>] [--url <url>] [--json]` reports whether an MCP endpoint is connected (`connected`) and which URL it uses.
- `disconnect [-y, --yes]` removes the configuration. It asks for confirmation unless `--yes` is passed.

## Environment Variables and Paths

Bitig follows the XDG Base Directory Specification. Relative XDG values are ignored.

| Purpose        | Location                                                                     | Resolution order                                                            |
| :------------- | :--------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| Data directory | `$XDG_DATA_HOME/bitig` (default `~/.local/share/bitig`)                      | `--data-dir` > `BITIG_DATA_DIR` > `data_dir` in `config.yaml` > XDG default |
| Config file    | `$XDG_CONFIG_HOME/bitig/config.yaml` (default `~/.config/bitig/config.yaml`) | `--config` > `BITIG_CONFIG` > XDG default                                   |
| Runtime lock   | `$XDG_RUNTIME_DIR/bitig/` when set                                           | Falls back to `<dataDir>/.bitig.lock`                                       |

Environment variables read by the local CLI:

- `BITIG_DATA_DIR`: data directory override.
- `BITIG_CONFIG`: configuration file override.
- `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_RUNTIME_DIR`: base directories.
- `BITIG_API_KEY`: token read by `@bitig/cli connect` when `--token` is not given.

## config.yaml

The configuration file is validated strictly. Unknown keys cause an error.

```yaml
# ~/.config/bitig/config.yaml
data_dir: ~/.local/share/bitig
```

| Key        | Type   | Description                                                  |
| :--------- | :----- | :----------------------------------------------------------- |
| `data_dir` | string | Data directory. A leading `~` expands to the home directory. |

A missing default config file is ignored. A missing file passed with `--config` or `BITIG_CONFIG` is an error.

## Workspace Linking

`bitig init` writes `.bitig` in the workspace root:

```text
project_id: <project-id>
```

Commands run inside that directory use the linked project unless `-p` is passed. AI agents use the same file to find the project.
