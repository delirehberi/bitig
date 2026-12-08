---
title: Work queues
description: Plan and run cross-project task queues with lanes, waves, and isolated T3 worktrees.
section: features
order: 70
summary: Turn task codes or a prompt into a reviewed queue, then track its project lanes and parallel runs.
keywords:
  - work queues
  - queue
  - lanes
  - waves
  - worktrees
  - umbrella tasks
---

The workspace **Queue** at `/queue` shows cross-project work queues and their task entries. In Cloudflare mode, the **Start work** prompt on Overview can turn a free-text request or list of ticket codes into a queue plan. MCP clients can preview and queue work with `plan_work_queue`, `queue_tasks`, and `list_work_queues`.

## Preview a plan

Enter task codes such as `BIT-92` or a prompt such as `Start BIT-92 to BIT-96 and APP-12`, then choose **Plan**. The preview resolves codes, checks each task's approval and dependency state, and groups work by project. It also estimates waves from dependencies and task run profiles, including declared touched paths and parallel-safety settings.

Review the classifications before queueing. A task that needs approval stays out until a person approves it. A task waiting on a dependency can be queued only when its blocker is included; tasks already running, already queued, completed, missing, awaiting a person, or belonging to an unlisted parent are not started. The preview may offer actions to approve a task, add its missing blocker, or map an unconnected project.

MCP `plan_work_queue` returns a preview without creating or changing tasks. When you are ready, the dashboard confirms the reviewed plan. An MCP agent can call `queue_tasks` with task codes and the prompt that produced them, then use `list_work_queues` to inspect the saved queues. Agents cannot approve tasks: a task marked `needs_approval` remains excluded until a person approves it.

## Lanes and waves

Each project is a separate queue lane. Independent lanes can run at the same time, subject to the connected T3 host's parallel-run capacity. Within a lane, the preview places dependency-ready tasks into waves. At runtime, Bitig recalculates readiness as task state changes; the preview is an estimate, not a launch guarantee.

A one-task lane launches that task on its own worktree branch. A lane with multiple tasks gets a queue umbrella task, and the dispatcher launches the umbrella. The umbrella coordinates its child tasks using the same parallel child flow as other umbrella tasks. Children with dependencies wait until the earlier child has been merged, even if that child task has already been marked complete.

## Parallel children and isolated worktrees

Before starting a child batch, the umbrella run must commit its own work and report clean Git metadata with `report_t3_git_metadata`, including its `branch`, `headSha`, `worktreePath`, and `dirty: false`. Bitig uses the reported umbrella branch as the base for each child worktree. Each child works on `bitig/<child-code>` and stays within its declared paths.

Bitig starts only children that are approved, dependency-ready, and safe to run together. It checks declared path overlap, project serial paths, and the configured parallel-child limit. Tasks with no declared touched paths or with `parallelSafe: false` run alone. The umbrella waits until every child in the current batch ends, then receives one summary of the outcomes in task order.

## Merge and report results

The umbrella merges completed child branches into its integration branch in task order. After each merge, it runs `make check`, then calls `report_child_merge` with the umbrella task, child task, and resulting merge commit SHA. This records the merge and releases same-lane dependency gates. Report updated clean metadata before launching another child batch so it branches from the new integration commit.

Each run should report its branch, commit SHA, worktree path, whether it is dirty, changed paths, and diff statistics through `report_t3_git_metadata`. Child sessions report their own metadata and complete their tasks; they do not merge branches or open pull requests. The umbrella opens one pull request for the lane after all children have been merged.

## Track and control a queue

Open **Queue** to see queue state, lane progress, entries, and reasons that an item is waiting. Pause holds new launches while active sessions continue. Resume restarts dispatch. Cancel stops the queue's runs and returns unstarted tasks to the backlog. You can skip an unstarted entry or retry a failed, skipped, or cancelled one; a retry creates a fresh queue entry and may explicitly use the next run level up.

An offline host can leave an entry waiting until it reconnects. A provider limit can pause an item in `limited` state while Bitig waits for a confirmed provider or reset time. These conditions do not mark the task complete. See [Run levels and failover](/docs/features/run-levels-and-failover) for model routing and recovery, and [T3 orchestration](/docs/features/t3-orchestration) for connecting hosts.
