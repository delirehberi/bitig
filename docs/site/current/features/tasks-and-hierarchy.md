---
title: Tasks and Hierarchy
description: Task lifecycle, priorities, labels, due dates, checklists and run plans, dependencies, mentions, umbrella hierarchies, and the task basket.
section: features
order: 20
summary: How tasks move through todo, in_progress, done, and archived; how dependencies block work; how umbrella tasks group children; and how to queue tasks in the basket.
keywords:
  - tasks
  - status
  - checklist
  - run plan
  - dependencies
  - blocked
  - umbrella
  - parent task
  - task basket
---

A **task** is a unit of work inside a project. It has a title, an optional description, a checklist, and a ticket code such as `BIT-12` (see [Projects and Workspaces](/docs/features/projects-and-workspaces)). Tasks can depend on other tasks, sit under an umbrella task, and be grouped in the task basket.

## Lifecycle

A task has four statuses:

| Status        | Meaning                                                                   |
| ------------- | ------------------------------------------------------------------------- |
| `todo`        | Not started. New tasks start here.                                        |
| `in_progress` | Someone or some agent has started the work. Bitig records the start time. |
| `done`        | Finished. Bitig records the completion time and who completed it.         |
| `archived`    | Hidden from the active views. Restorable, not deleted.                    |

Moving a task to `in_progress` or `done` can be refused in two cases. A task that is waiting for approval cannot be started or completed by an agent, and a task with unfinished dependencies cannot be started or completed at all (see [Dependencies](#dependencies)).

In the web workspace, open a task from the **Tasks** page in the left rail, change its status there, and use **Archive** in the task detail to archive it. Agents change status with `update_task` (`status` field) and finish work with `complete_task`.

## Priorities, Labels, and Due Dates

- **Priority** is one of `trivial`, `low`, `medium`, `high`, or `urgent`. Set it on the task or with `update_task`.
- **Labels** are free-text tags. Use them to group work (`docs`, `bug`, `P3`).
- **Due date** is a calendar date (`YYYY-MM-DD`). Set `dueDate` with `update_task`, or clear it with `null`.

## Checklists and Run Plans

A task's checklist is an ordered list of steps. Each step has text and a done flag. A person can write the checklist by hand, and agents can write it as a **run plan**.

- `set_plan` writes a run plan into an **empty** checklist, one unchecked step per entry. It never replaces a checklist that already has steps. Those steps belong to a person or an earlier run, so the agent works against them, and asks a person before changing them.
- `set_plan_step` changes one step by its 1-based index to `todo`, `doing`, `done`, or `skipped`. A `skipped` step needs a note, which is saved as a comment on the task.
- `report_checks` records the final result of a check command (for example `make check`) on the task.

Agents run under approval gates for some plan changes. Editing a step a person wrote is one of them, and the agent asks with `request_approval` first (see [Human in the Loop](/docs/features/human-in-the-loop)).

## Dependencies

A task can depend on other tasks. Dependencies are stored in `dependsOn`, and Bitig derives `blockedBy` from it: the dependencies that are not yet `done` or `archived`.

- A task with unfinished dependencies is **blocked**. It cannot move to `in_progress` or `done`.
- `list_tasks` with `blocked: false` returns the tasks that are free to start.
- Set dependencies when you break work into ordered tasks, with `add_task` or `update_task` and `dependsOn: ["BIT-63"]`.

### Overriding a Block

A person can override a block from the web UI. When a status change is refused for a blocked task, the **Task is blocked** dialog lists the unfinished dependencies. Confirming the dialog completes the change and records a `dependency_override` entry in the task's activity, so the override stays visible in history.

Agents cannot override a block. The override flag is never set for agent actions, so the agent must finish the blocking tasks first or ask a person with `needsHuman`.

## Mentions

Writing `#BIT-12` in a task description or checklist links the two tasks. Mentions are case-sensitive for the project key and must match the ticket code format (`#` followed by the key, a hyphen, and a number). A mentioned task shows the link in its details. A mention does not create a dependency or a parent-child relationship: use `dependsOn` or `parentId` for those.

## Umbrella Tasks and Hierarchy

Larger efforts can be split into an **umbrella** task and its children. Bitig stores this explicitly in the `parentId` field of each child.

- Set `parentId` on a child with `add_task` or `update_task`. Pass `null` to detach it.
- In **explicit** mode (the default), only `parentId` defines the hierarchy.
- In **legacy** mode, Bitig infers parent-child links from run ancestry, mentions, checklists, and reverse dependencies. `list_legacy_hierarchy_inventory` lists these inferred links with their provenance and conflict flags, so a person can review them before importing them into `parentId`. The inventory is read-only.

An umbrella can start its children in parallel with `start_ready_children`. It picks the next batch of child tasks that are approved, unblocked, and parallel-safe, and starts each in its own worktree. The umbrella must first report clean git metadata. Children that are still running are reported back to the umbrella when they finish. Deleting a task that still has child tasks is refused.

A task cannot be moved to another project while it has a parent or children.

## Task Basket

The **task basket** is a personal shortlist of tasks, stored in your browser. It holds ticket codes, not task data, so it can list tasks from several projects.

- Use the basket toggle on a task row or card to add or remove a task.
- The **Basket** bar shows the codes in the order you added them, each with a remove control.
- **Plan queue** opens the queue planner with the basket's tasks, so you can turn the shortlist into a work queue.

Because the basket lives in local browser storage, it is not shared between devices or people.

## Related Pages

- [Projects and Workspaces](/docs/features/projects-and-workspaces) covers the keys and ticket codes these tasks use.
- [Human in the Loop](/docs/features/human-in-the-loop) covers approvals, `needsHuman`, and the triage queue.
- [Checkpoints and Memory](/docs/features/checkpoints-and-memory) covers saving progress on a task between runs.
