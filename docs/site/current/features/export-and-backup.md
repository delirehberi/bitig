---
title: Export, Backup, and Storage Migration
description: Where attachments live under each storage mode, how to export and import a project as JSON, how full backups and restores work, and how to move data between Local Markdown and Cloudflare D1.
section: features
order: 110
summary: Attachment storage on the local filesystem and in Cloudflare R2, JSON project export and import, full backup and restore, and moving data between Local Markdown and D1 without changing IDs.
keywords:
  - export
  - import
  - backup
  - restore
  - attachments
  - R2
  - Local Markdown
  - D1
  - migration
  - bundle
---

Bitig stores data in one of two modes. Local Markdown keeps each project as a folder of files on disk. Cloudflare D1 keeps everything in a hosted database. Exports, backups, and attachments follow those modes, so this page covers both.

## Storage Modes at a Glance

| Data                                             | Local Markdown                                   | Cloudflare D1                    |
| ------------------------------------------------ | ------------------------------------------------ | -------------------------------- |
| Projects, tasks, comments, checkpoints, webhooks | Markdown and YAML files under the data directory | Database tables                  |
| Attachment files                                 | `<taskId>.files/` next to the task file          | R2 bucket bound as `ATTACHMENTS` |
| JSON export and import                           | Yes                                              | Yes                              |
| Full backup and restore                          | Yes                                              | Yes                              |

## Attachments

Attachments are files uploaded to a task. Each file is limited to 4 MiB.

- **Local Markdown** writes each attachment's metadata and binary into a `<taskId>.files/` directory beside the task's Markdown file. Copying the project folder copies its attachments.
- **Cloudflare D1** stores attachment metadata in the database and the file bytes in the R2 bucket bound to the Worker as `ATTACHMENTS`. Configure the binding in `apps/worker/wrangler.jsonc` before you upload anything in this mode.

Upload, download, and delete use the task and attachment routes:

- `POST /api/tasks/:id/attachments` uploads a file to a task.
- `GET /api/attachments/:id` downloads a file.
- `DELETE /api/attachments/:id` removes it. In D1 mode the R2 object is removed too.

Project exports and full backups do not include attachment files. They carry tasks, comments, checkpoints, and webhooks only. To keep attachments, copy the `.files` directories (Local Markdown) or the R2 bucket (D1) alongside each backup.

## Project Export and Import

A project export is a single JSON bundle. It contains the project, its tasks, comments, checkpoints, and webhooks. IDs and timestamps are kept exactly, so the bundle can be imported into either storage mode.

### Export a project

Use the CLI, which reads and writes the Local Markdown data directory:

```bash
bitig export <projectId> --file backup-project.json
```

Without `--file`, the bundle is printed to stdout. In Cloudflare mode, a signed-in client can call `GET /api/projects/:id/export` instead.

### Import a project

```bash
bitig import backup-project.json
```

The CLI import writes the bundle into the Local Markdown data directory. Re-importing the same bundle updates existing records in place rather than creating duplicates. The hosted edition does not have a single-project import endpoint; to load a bundle into D1, use a full backup restore as described below.

Bundles are validated against a schema when they are read. A bundle is rejected if a checkpoint refers to a task outside the bundle, or if two checkpoints share the same task and step number.

## Full System Backup and Restore

A full backup contains every project in the storage provider, each as a project bundle.

```bash
bitig backup --file bitig-backup-2026-12-08.json
bitig restore bitig-backup-2026-12-08.json
```

In Cloudflare mode, the same data is available over REST:

- `GET /api/backup` returns the full backup.
- `POST /api/backup/restore` takes a backup JSON as the request body and restores it.

The permission model lists backup export as an `editor` permission and backup import as an `owner` permission. See [Organisations and Sign-In](/docs/features/organisations-and-auth) for the roles.

Restore applies each project in the backup, so it updates matching records and adds missing ones. It does not delete projects that are absent from the backup. Restore into an empty or disposable deployment first when you are testing a backup.

## Moving Data Between Storage Modes

Projects and tasks move between Local Markdown and D1 through the same bundle format. Use this path when you switch a project from local files to the hosted edition, or the reverse.

1. Create a full backup of the source. For Local Markdown, run `bitig backup --file bitig-backup.json`. For D1, call `GET /api/backup` and save the response.
2. Load the backup into the target:
   - **Local Markdown:** `bitig restore bitig-backup.json`.
   - **Cloudflare D1:** send the file as the body of `POST /api/backup/restore`.
3. Compare project, task, and comment counts between the two sides before you stop using the source.

These fields are preserved exactly across the move:

- Project and task IDs.
- `createdAt` and `updatedAt` timestamps.
- Comment IDs, authors, and timestamps.
- `dueDate`, `priority`, `order`, `labels`, `dependsOn`, and `parentId`.

Before a move, keep a full backup of the source. Attachments are not part of the bundle, so copy them separately as described above.

## Migrating from Nostr Storage

Relay-based storage (`STORAGE_MODE=nostr`) has been removed. Current releases cannot read relay data, so a JSON backup is the only migration path. Before you upgrade a deployment that used relay storage, open the old dashboard and download a full JSON backup. After you deploy the D1-backed release, sign in with an allowlisted Nostr key and restore that backup. Keep the backup until project, task, comment, and checkpoint counts have been verified.
