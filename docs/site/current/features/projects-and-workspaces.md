---
title: Projects and Workspaces
description: Create, archive, and configure Bitig projects, including ticket code keys, project kinds, external resources, and .bitig workspace linking.
section: features
order: 10
summary: How projects group tasks, how ticket codes such as BIT-12 are assigned, how a repository binds to a project through a .bitig file, and how to backfill codes for older projects.
keywords:
  - projects
  - workspace
  - bitig file
  - ticket codes
  - project key
  - resources
---

A **project** is the container for tasks, checklists, comments, and agent runs. Every task belongs to exactly one project, and every project has a short **key** that prefixes the ticket codes of its tasks.

## Creating a Project

In the web workspace, open **Projects** in the left rail and choose **New Project**. Give the project a name and, optionally, a key, a kind, a description, and external resources.

Agents create projects with the `create_project` MCP tool. Its response includes `bitig_file_content`, which you save as a `.bitig` file in the repository root (see [Linking a Repository](#linking-a-repository) below).

## Project Keys and Ticket Codes

A project key is 2 to 10 characters, starts with a letter, and uses only uppercase letters and digits (`BIT`, `NEWS2`). Keys are unique across all projects in an organisation and compared case-insensitively.

When you do not supply a key, Bitig derives one from the first three letters or digits of the project name (`Bitig` becomes `BIT`, `news.emre.xyz` becomes `NEW`). Leading digits are skipped. If the name has fewer than two usable characters, the key `PRJ` is used. If a derived key is already taken, Bitig appends a counter instead (`BIT2`, `BIT3`, and so on).

Every task receives a number that is unique within its project. The **ticket code** combines the two: project key, a hyphen, and the task number, for example `BIT-12`. Ticket codes are assigned by storage and cannot be set by callers. Anywhere Bitig accepts a task ID, it also accepts the ticket code, and `projectId` accepts the project key.

Projects created before ticket codes existed may lack a key, and their tasks may lack numbers. Run `backfill_ticket_codes` on such a project to give it a key if needed and to number its tasks, oldest first. The tool is safe to run again, and existing codes never change.

## Project Kinds

Each project has one kind. It describes the context of the work and does not change how tasks behave.

| Kind          | Use for                                   |
| ------------- | ----------------------------------------- |
| `paid`        | Client or commercial work                 |
| `hobby`       | Side projects (default)                   |
| `open_source` | Public projects with outside contributors |
| `personal`    | Personal administration and errands       |
| `internal`    | Work for your own organisation            |

## External Resources

A project can list up to 50 external resources. Each resource has a type, a label of up to 200 characters, and an `http` or `https` URL of up to 2048 characters.

| Type            | Typical link                              |
| --------------- | ----------------------------------------- |
| `repository`    | Git hosting URL for the codebase          |
| `issue_tracker` | Issue board outside Bitig                 |
| `design`        | Mockups, design files, or a design system |
| `documentation` | Specs, runbooks, or public docs           |
| `other`         | Anything else                             |

Resources are stored with the project and are set through the project form or `create_project` and `update_project`.

## Linking a Repository

A `.bitig` file in a workspace root tells agents which project the repository belongs to. Its content is a single line:

```text
project_id: <project-id>
```

Agents that start in a repository look for this file first and pass its `project_id` to task tools. When the file is missing, they call `list_projects` to find a matching project, or `create_project` to make one, and then save the file. Projects can also be bound to a folder on a T3 Code host. Pass the host and folder to `create_project`, or change the binding later with `update_project` (`workspaceRoot`, `hostId`, and `force`).

## Archiving and Deleting

Archiving hides a project from the default project list without deleting its tasks.

- **Web:** use **Archive** on the project card or in the project view. Open the **Archived** view on the Projects page and use **Recover** to restore a project.
- **MCP:** call `update_project` with `archived: true`. Use `archived: false` to restore it.

An archived project has no actionable work: `next_task` returns no tasks for it.

Deleting is permanent. `delete_project` removes the project and all of its tasks. Prefer archiving unless the data is genuinely disposable.

## Related Pages

- [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) covers the task lifecycle that happens inside a project.
- [Human in the Loop](/docs/features/human-in-the-loop) covers approval gates that a project can set as defaults.
- [Documentation home](/docs) lists every section of this documentation.
