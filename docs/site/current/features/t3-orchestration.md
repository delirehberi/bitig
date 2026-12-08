---
title: T3 orchestration
description: Connect T3 Code hosts, link project folders, run tasks, and follow live activity.
section: features
order: 50
summary: Set up host access, launch task runs, review activity and stuck-run alerts, report checks, and use planning conversations.
keywords:
  - t3
  - orchestration
  - runs
  - conversations
  - checks
---

Bitig uses T3 Code hosts to run coding sessions for tasks and projects. An organisation can connect multiple hosts, then link each project to a folder on one host. Members can launch and follow runs on mapped projects; organisation owners manage host connections and folder mappings.

## Connect a T3 Code host

An organisation owner connects a host from **Settings** using its T3 Code OAuth flow. Before connecting, make sure the host is running T3 Code and its HTTPS `/mcp` endpoint is reachable by the Bitig Worker. The host also needs a projects root and T3 worktree configuration. Reauthorise a host from Settings if its OAuth access expires.

You can connect more than one host. Each connection keeps its own credentials, projects root, model capabilities, and run history. When you connect a host, grant the full access requested by T3 so Bitig can register existing project folders. Bitig does not clone repositories or create their folders for you.

For host prerequisites and folder registration, see the T3 host notes in the repository's `docs/t3-hosts.md`.

## Link a project folder

Register an existing folder when creating a project or from the project's **T3** panel. Choose the connected host and enter the absolute path or a path beginning with `~/`. The folder must already exist on that host. Bitig asks T3 to register it and links the resulting T3 project to the Bitig project.

A Bitig project has one active host mapping at a time. If registration fails, the Bitig project remains available; correct the path or host permissions and retry from the project panel. Unregistering removes the T3 project registration and link but leaves its folder and files on the host. Active or offline runs must be stopped before a mapping can be changed.

## Launch a task run

Open a task in a mapped project and use **Start in T3** in its T3 panel. An agent can also launch a run with MCP `start_t3_thread({ taskId })`. Before launch, the task must be approved, its dependencies must be complete, and the project must have a connected host mapping. A run can be queued while its host is offline and dispatched after the host reconnects.

Bitig resolves a model for the host from the task's run profile, project default, and organisation levels. A one-run choice in the launch dialog or MCP call applies only to that run. See [Run levels and failover](/docs/features/run-levels-and-failover) for model setup and recovery behavior.

## Follow activity and logs

The task's T3 panel and the workspace's live activity views show the run state, current host, model selection, progress, and available run controls. The task timeline retains run milestones, check results, and relevant status changes so people can review what happened after a run ends. Run controls and replies are sent to the host recorded for that run; Bitig does not silently switch a run to another host.

### Stuck-run alerts

While a run is working, Bitig checks live T3 activity for stalled progress. An idle alert uses a ten-minute default, and separate signals detect repeated failures of the same command, repeated edits to one file during a checklist step, and unusually slow checklist steps. Approval waits and terminal runs are not treated as stuck. Alerts are advisory: Bitig does not stop or steer a run automatically. Use the alert's **Steer** or **Stop** action while the run is still working, or open the task to review its activity.

## Report check results

After a check command finishes, report its final result once with MCP `report_checks`, including the command, `passed` or `failed`, and a short summary. For example, report `make check` with the final pass count or the main failure. The result is saved as a run timeline milestone; reporting the same command again replaces its earlier result.

## Planning conversations

Open **Conversations** at `/conversations` to review planning threads. Conversations can be scoped to a project or used for organisation-wide planning. A project conversation uses that project's T3 host mapping; connect a host and link the project first if the conversation needs a T3 session. Conversations are a place to discuss and shape work; launch task runs separately from task details or an orchestration workflow.

For parallel task execution and cross-project queues, see [Work queues](/docs/features/work-queues).
