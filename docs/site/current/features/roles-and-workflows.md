---
title: Roles and workflows
description: Assign organisation roles to tasks, shape how agent runs start, and hand work from one role to the next.
section: features
order: 80
summary: Use the five seeded role templates, tune them for your organisation, route new tasks to roles, and control handoffs between roles.
keywords:
  - roles
  - role templates
  - autonomy
  - role routing
  - handoffs
  - role transitions
  - workflows
---

A **role** is a reusable agent persona: a name, a system prompt, a default run level, a tool allowlist, and the other roles it may hand work to. Bitig ships five global role templates, and every organisation sees them. You assign a role to a task, and the role's prompt shapes the T3 run that starts for that task.

Use `list_org_roles` from an MCP client to read the roles for your organisation, including your overrides and any pending template update.

## Seeded role templates

| Role (slug)                                   | Purpose                                                          | Default run level | Hands off to                              |
| --------------------------------------------- | ---------------------------------------------------------------- | ----------------- | ----------------------------------------- |
| Junior Web Developer (`junior-web-developer`) | Small, well-scoped features and fixes with tests.                | `standard`        | `code-reviewer`                           |
| Project Manager (`project-manager`)           | Breaks goals into ordered tasks and tracks progress.             | `cheap`           | `junior-web-developer`, `devops-engineer` |
| Code Reviewer (`code-reviewer`)               | Reviews changes for correctness, security, and tests.            | `strong`          | `junior-web-developer`, `devops-engineer` |
| DevOps Engineer (`devops-engineer`)           | Keeps build, CI, and deployment configuration reproducible.      | `standard`        | `code-reviewer`                           |
| Marketing Assistant (`marketing-assistant`)   | Drafts launch copy and campaign briefs without inventing claims. | `cheap`           | `project-manager`                         |

Each template has a version. When Bitig ships a newer version of a template, an organisation whose copy is older sees an **update available** with a field-by-field diff.

## Organisation settings

Every member can read roles in **Settings → Organisation → Roles**. Organisation owners can edit them. Edits are stored per organisation and never change the global template.

- **Overrides.** Owners can override a template's name, description, system prompt, capabilities, tool allowlist, default run level, and handoff targets for their organisation. Clearing an override returns that field to the template value.
- **Autonomy.** Each role is `manual`, `supervised` (the default), or `autonomous`. Autonomy is an organisation setting and is not part of the template.
- **Token budget.** Each role can carry an optional token budget. It is an organisation setting too.
- **Template updates.** For a pending update, an owner chooses one of three actions: merge the new template version, ignore it, or reset the role to the template. Each action is a `POST` to `/api/orgs/:id/roles/:slug/:action`.
- **Role metrics.** The Roles settings include a metrics table with one row per role and template version. It shows runs, bounce rate, and average time, so you can compare how each version of a role performs.

Autonomy controls how far a role may act without a person. A `manual` role is started by a person, never by the automatic router. Runs of a role that is not `autonomous` always list the deploy approval gate, even when the task does not request it. Deploys therefore need approval unless the role is `autonomous`.

## Assign a role to a task

Set a role on a task by passing `roleId` to `add_task` or `update_task`. The value is a seeded template ID. Pass `null` to `update_task` to remove the role. You can also let **role routing** choose one when the task is created (see below).

A task's role decides three things: the prompt its run starts with, the tools the run may call, and the handoffs it may make.

## How role runs start

When you launch a task with `start_t3_thread` or from the dashboard, a role-bound run composes its prompt in this order:

1. The organisation's base prompt, if one is set.
2. A `## Role:` section with the role's name and system prompt.
3. A short project memory trust notice.
4. The project brief. Only role-bound runs start with the brief.
5. The task prompt.
6. The handoff packet from the previous role, when the run follows a handoff.

Tasks without a role start with the task prompt alone.

During a role-bound run, the agent may call only the MCP tools on the role's **tool allowlist**, plus four tools every run may use: `memory_search`, `memory_get`, `memory_verify`, and `request_approval`. For example, Junior Web Developer may call `handoff_task` and `save_checkpoint`, but not `add_task`. A call outside the allowlist is refused for that run.

## Route new tasks to roles

Organisation owners set **role routing** in the Settings organisation page. Routing is opt-in: an organisation that has never saved routing settings creates tasks without a role, as before.

A routing rule matches a task by its label, its project ID, or both, and names a role slug. Rules are checked in the order you set them. When a task has no explicit `roleId`, Bitig applies the first matching rule and records the choice as a comment from `role-router`.

When no rule matches, Bitig asks the organisation's AI router to choose a role from the role list. A choice is used only when the model's confidence reaches the **confidence threshold**, which defaults to 0.6. If the model answers with an unknown role, does not answer, or falls below the threshold, the task goes to the Project Manager and the comment explains why.

A routing failure never blocks task creation. The task is created without a role, and the comment says that routing failed.

## Handoffs between roles

A role run hands work on with `handoff_task`. The handoff saves a packet, which contains the summary of the work done and the suggested next role. The handoff does not complete the task. Save your checkpoint and Git metadata first, then end the turn.

A handoff can name only the roles in its own handoff targets. Roles that do not list `handoff_task` in their allowlist cannot hand off at all.

Who moves the task to the next role depends on the organisation's **automatic handoffs** setting:

- **Off (the default).** A person confirms the next role in the task details. The confirmation requires the editor role or higher. A suggestion that the current role does not allow is rejected.
- **On.** After the turn ends, Bitig picks the next role and starts its run. The router uses the suggested role when it is an allowed target. Otherwise it uses the first allowed target in the organisation's configured order.

Automatic handoffs stop and set `needsHuman` on the task, with a message beginning `Handoff stopped:`, in these cases:

- The task reached the **hop limit**. The default is 10 confirmed hops, and owners can set up to 100.
- The task bounced between two roles, going A → B → A → B → A.
- The next role has `manual` autonomy, so a person must start it.
- The source role has no allowed target left.

Confirming the handoff clears the stop. Confirmed hops restart loop detection, so a person's decision begins a new sequence.

Umbrella child runs are not advanced automatically. A person must confirm the next role for them.

## Related guides

- [T3 orchestration](/docs/features/t3-orchestration) covers launching runs and reading run activity.
- [Run levels and failover](/docs/features/run-levels-and-failover) covers the run level each role's default maps to.
- [Work queues](/docs/features/work-queues) covers running several role-assigned tasks in parallel.
