---
title: Plan a Roadmap with an Agent
description: Install the Bitig planning plugin and turn a feature idea into an ordered umbrella plan with dependencies and run profiles.
section: tutorials
order: 10
summary: Use the Bitig plugin to shape a feature idea into a reviewable roadmap and prepare independent tasks for agents.
keywords:
  - roadmap
  - planning
  - umbrella task
  - dependencies
  - run profile
---

Use this workflow when a feature is too large for one agent run. You will create a parent umbrella task, then ordered child tasks that state their dependencies and the files they may touch.

## 1. Install and connect the Bitig planning plugin

Install the Bitig plugin in your agent client using that client's plugin installation flow. Enable the **bitig-planning** skill so the agent records plans as Bitig tasks rather than a separate roadmap file. Connect the client to the Bitig project that owns the work, and confirm that the project key is available (for example, `BIT`).

If your client supports project workspace linking, open the repository that contains the project's `.bitig` link. Otherwise, identify the project by its key when you ask the agent to create tasks. See [Connect an Agent](/docs/getting-started/connect-agents) and the [MCP Tools Reference](/docs/reference/mcp-tools).

## 2. Describe the outcome and constraints

Give the agent the desired user outcome, acceptance criteria, relevant repository paths, and constraints such as compatibility or deployment requirements. Ask it to inspect existing work before proposing tasks. For example:

> Plan an export progress indicator for large backups. First inspect the existing export and backup flow. Propose one umbrella task and ordered implementation tasks, with dependencies, acceptance checks, and narrow touched-path globs. Do not implement the feature yet.

The agent should check existing project tasks to avoid duplicating active work. It should use the project's configured run levels rather than inventing keys.

## 3. Review the umbrella and child tasks

The umbrella describes the outcome and links the implementation work together. Each child should be small enough to implement and verify in one run. A typical breakdown might be:

1. Add progress events to the export service.
2. Add a progress display to the export dialog, depending on the service change.
3. Document the behavior and verify the full build, depending on the UI change.

Check that the children are explicitly contained under the umbrella, and that dependency order is represented with `dependsOn`. Containment (`parentId`) groups tasks; dependencies block a child until prerequisites are complete. Read [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) for the distinction.

## 4. Check each run profile

Every child should use a configured level such as `cheap`, `standard`, or `strong`, with a short reason that matches the work. Give each child a narrow `touches` list such as `apps/web/src/components/export/**`. Mark a child `parallelSafe: true` only when it can run alongside siblings without conflicting edits. A child with no declared paths or with `parallelSafe: false` must run alone.

Profiles guide model selection and safe scheduling; they do not grant extra permissions. See [Run Levels and Provider Failover](/docs/features/run-levels-and-failover) and [Worker configuration](/docs/reference/configuration) for related host setup.

## 5. Approve the plan and track it in Bitig

Review task names, scope, dependency links, and run profiles in the project. New tasks can wait in **Awaiting approval**; a person must approve them before an agent can start them. Once approved and unblocked, start an appropriate child or use an umbrella run to start a safe batch.

Keep progress on the tasks themselves: check off their run plans and record verification commands there. For a single task, see [Human in the Loop](/docs/features/human-in-the-loop); for parallel child runs, continue with [Run parallel umbrella tasks](/docs/tutorials/run-parallel-umbrella-tasks).
