---
title: Run Parallel Umbrella Tasks
description: Prepare independent child tasks, launch safe batches in isolated worktrees, and merge verified branches under an umbrella task.
section: tutorials
order: 20
summary: Run approved, dependency-ready children in parallel and integrate their work in task order.
keywords:
  - umbrella task
  - parallel agents
  - worktree
  - start_ready_children
  - merge
---

An umbrella task can coordinate a larger change while child tasks run in separate Git worktrees. Bitig selects only children that are approved, unblocked, and safe to run together. Start with a reviewed plan; see [Plan a Roadmap with an Agent](/docs/tutorials/plan-a-roadmap-with-an-agent).

## 1. Make the children ready to run

Create explicit child tasks under the umbrella. Give each child a useful description, acceptance criteria, and a run profile with:

- A configured model `level` appropriate to the work.
- Specific repository `touches` globs.
- `parallelSafe: true` only if it can run concurrently with other children.
- `dependsOn` entries for prerequisites.

Avoid overlapping touched paths in the same batch. Shared migrations, lockfiles, or global configuration usually need serial work. A child with no touched paths is treated conservatively and runs alone. Review the rules in [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) and [Run Levels and Provider Failover](/docs/features/run-levels-and-failover).

## 2. Confirm the launch gates

Approve each child that is waiting for approval and finish its dependencies. Connect the umbrella project to a T3 host and ensure the host has valid credentials. The umbrella agent must report clean Git metadata before starting children; this records the base branch and commit from which child worktrees are made.

The umbrella agent can then call `start_ready_children` with the umbrella task ID. Bitig determines the next eligible batch and starts each child in its own worktree on a `bitig/<child-code>` branch, based on the umbrella branch. A `max` argument can limit the requested batch size, subject to the organization's configured parallel-child limit. See [`start_ready_children`](/docs/reference/mcp-tools#startreadychildren).

## 3. Let the batch finish

Do not start overlapping child work in the same worktree. The umbrella run waits for the active batch and receives each child's result, branch, commit, and diff summary. If a child fails or reports that it changed files outside its declared paths, review that result before integrating it.

Children that depend on unfinished siblings are not eligible yet. After integrating a batch, launch the next ready batch so it starts from the updated umbrella branch.

## 4. Merge in task order and verify

For each completed child, check out its `bitig/<child-code>` branch and merge it into the umbrella branch in the task's order. Resolve conflicts carefully, then run the project's required checks. Record the merge against the child with `report_child_merge` and remove the child worktree and branch after the merge is verified.

When all children are integrated, run the full project checks on the umbrella branch and review the combined diff. The umbrella owns the integration result; child branches are not a substitute for verifying the combined change. For task dependencies and run history, see [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) and [MCP Tools Reference](/docs/reference/mcp-tools).
