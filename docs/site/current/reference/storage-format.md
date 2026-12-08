---
title: Local Storage Format
description: On-disk layout of the local Markdown data directory, UUIDv7 path-as-identity rules, task and comment file formats, and the .bitig workspace link file.
section: reference
order: 40
summary: How the local bitig CLI and MCP server store projects, tasks, comments, checkpoints, attachments, and webhooks as plain files, and how .bitig links a workspace to a project.
keywords:
  - storage
  - markdown
  - layout
  - uuidv7
  - frontmatter
  - bitig-file
---

The local backend (`bitig` CLI and `bitig mcp`) stores everything as plain files in the data directory. The default location is `~/.local/share/bitig/`; see [CLI Reference](/docs/reference/cli#environment-variables-and-paths) for overrides. You can read, grep, and version-control the directory with ordinary tools. Do not edit files while a Bitig process is writing to them.

## Directory Layout

```text
<dataDir>/
  <projectId>/
    _project.yaml                     project metadata
    _webhooks/
      <webhookId>.yaml                webhook configuration
    <taskId>.md                       task: YAML frontmatter + Markdown body
    <taskId>.comments/
      <commentId>.md                  one comment per file
    <taskId>.checkpoints/
      <checkpointId>.json             one execution checkpoint per file
    <taskId>.files/
      <attachmentId>.json             attachment metadata
      <attachmentId>.bin              attachment payload
  .bitig.lock                         fallback lock file (see Locking)
```

Only entries with valid identifiers are treated as data. Dotfiles, `.git`, notes, and any other names are ignored.

## Identity Rules

The path is the identity. IDs are never written inside a file, because the file name carries them.

- Project, task, comment, checkpoint, webhook, and attachment IDs are UUIDv7 strings. The directory name is the project ID.
- A task's file name is `<taskId>.md`. Its sibling directories share the same stem: `<taskId>.comments/`, `<taskId>.checkpoints/`, and `<taskId>.files/`.
- Only names that are valid UUIDv7 (with the matching suffix) are entities. Any other name is skipped.
- Paths are built only from validated IDs and fixed constants. Caller-supplied path segments cannot contain `..`, absolute prefixes, or separators.
- Renaming a file changes its identity. Moving a task to another project creates a new file under the target project and gives it a new ticket code.

Ticket codes such as `BIT-12` are derived at read time from the project key and the task's number. They are not stored as a separate identity.

## Project File: `_project.yaml`

Holds the project's YAML metadata. The fields include `name`, `key`, `description`, `kind`, `archived`, and `resources` (outside links with type and label).

## Task File: `<taskId>.md`

A Markdown file whose YAML frontmatter holds the task's structured fields and whose body holds the description.

Frontmatter keys used by the codec include:

- `number`: sequence number used for the ticket code.
- `title`, `status`, `priority`, `labels`, `order`
- `checklist`: subtask entries with checked state.
- `activity`: the task's change history.

The description is the Markdown body after the frontmatter. Parsing is strict. A file that fails to parse is reported as a `corrupt` storage error that names the file.

## Comments: `<taskId>.comments/<commentId>.md`

Each comment is a Markdown file. The frontmatter records the author and creation time, and the body is the comment text.

## Checkpoints: `<taskId>.checkpoints/<checkpointId>.json`

Each execution checkpoint is a JSON file for one step. A later save for the same step overwrites that step's file.

## Attachments: `<taskId>.files/`

Each attachment has a `<attachmentId>.json` metadata file and a `<attachmentId>.bin` payload.

## Webhooks: `_webhooks/<webhookId>.yaml`

One YAML file per webhook configuration. The file records the webhook's provider, enabled state, and mapping.

## Workspace Link: `.bitig`

`bitig init` writes a `.bitig` file to a workspace root. It is plain text with one key:

```text
project_id: 01a14ecf-281e-7436-8c52-a524c5fabc2f
```

The CLI and the MCP server read `project_id` from this file when a command or tool call omits a project. AI agents search for it in the workspace root. Running `bitig init` in a directory that already has `.bitig` requires `--force` to replace it.

## Locking

Writes take an advisory file lock. The lock lives in `$XDG_RUNTIME_DIR/bitig/` when that directory is set, and otherwise at `<dataDir>/.bitig.lock`. Two processes writing to the same data directory are serialised by this lock.

## Backups

`bitig backup` and `bitig export` write JSON, not the directory layout above. Use them to move data between machines or to keep an off-disk copy. Restoring a backup rewrites the directory from the JSON content.
