---
title: Migrate Local Data to Cloudflare
description: Export a local Markdown project or full backup, restore it into a Cloudflare D1 deployment, and verify the migration.
section: tutorials
order: 70
summary: Move projects from local Markdown storage to a Cloudflare D1 deployment with Bitig's JSON export and restore commands.
keywords:
  - migration
  - local Markdown
  - Cloudflare D1
  - export
  - backup
  - restore
---

Bitig's local Markdown and Cloudflare D1 storage use the same JSON bundle format. Export the source first, restore into the cloud deployment, then compare record counts before switching your workflow.

## 1. Prepare the Cloudflare deployment

Set up the Bitig Cloudflare deployment and confirm D1 migrations have been applied. Create an account with permission to restore backups; the REST backup restore endpoint requires the owner role. Keep the local source available until you have verified the imported data. See [Self-host Bitig on Cloudflare](/docs/tutorials/self-host-on-cloudflare) and [Quickstart Cloud](/docs/getting-started/quickstart-cloud).

## 2. Export one project or the full workspace

Use a project export when you want to move one project. Use a full backup to migrate every project in the local storage provider:

```sh
bitig export <projectId> --file project.json
bitig backup --file bitig-backup.json
```

Treat the JSON files as sensitive project data and store them securely. The CLI options are described in the [CLI Reference](/docs/reference/cli); the bundle format and preserved fields are covered in [Export and Backup](/docs/features/export-and-backup).

## 3. Restore into D1

For a migration to D1, use the full backup: the hosted edition has no single-project import endpoint. Sign in to the Cloudflare deployment as an organisation owner and submit the backup file to `POST /api/backup/restore` as the JSON request body. Use an authenticated REST client that can read the file directly; avoid placing session tokens in shell history. `bitig import <file>` imports a project bundle into Local Markdown storage, so it is useful for local restores but does not target D1.

Restore updates matching records and adds missing ones. It does not remove projects that are absent from the backup, so test on an empty deployment or a disposable environment first if you need to validate the result.

## 4. Verify the imported data

Compare project, task, and comment counts between local storage and D1. Open representative tasks and confirm their IDs, ticket codes, labels, dependencies, parent links, timestamps, and comments. Keep the export file until the checks are complete and the team is using the new deployment.

Attachments are not included in JSON bundles; copy them separately if your workspace uses them. For backup contents, restore behavior, and storage paths, see [Export and Backup](/docs/features/export-and-backup), [Storage Format](/docs/reference/storage-format), and [Organisations and Sign-In](/docs/features/organisations-and-auth).
