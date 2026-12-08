---
title: Human in the Loop
description: How agents and webhooks hand work to people through approval triage, needsHuman flags, run-time approval gates, task comments, and in-app and browser notifications.
section: features
order: 30
summary: The approval and attention signals Bitig uses to keep a person in control of agent work, and where each one appears in the web workspace.
keywords:
  - approval
  - pending approval
  - needsHuman
  - approval gates
  - request_approval
  - comments
  - notifications
  - triage
---

Bitig is built so that agents do routine work and people decide what matters. Four mechanisms put a person in the loop, and each one stops the agent in a different way:

- **Pending approval** holds a new task until a person accepts it.
- **`needsHuman`** flags a task that is blocked on a decision, an answer, or access.
- **Approval gates** make an agent ask before a risky action during a run.
- **Comments and notifications** carry the questions and answers, and tell people when they are needed.

## Approval Triage

Tasks created by agents and by webhooks start with `pendingApproval: true`. They sit in the triage queue until a person approves them. Until then, an agent cannot move them to `in_progress` or `done`, and an agent cannot approve them.

Where to find them in the web workspace:

- **Overview**, in the **Needs you** section, lists tasks in the **Awaiting approval** group. Each row has an **Approve** button that also clears the flag and moves the task to `todo`.
- **Tasks** shows an approval badge on each pending row. The row action approves a single task.
- The review list offers **Approve selected** for several tasks at once.

Approving a task sets `pendingApproval` to null and its status to `todo`. Webhooks can opt out of creating pending tasks for feedback submissions, using their `skipPendingFeedback` setting. Feedback tasks that are still pending are merged and triaged together.

List the tasks still waiting with `list_tasks` and `pendingApproval: true`.

## Needs Human Flags

`needsHuman` is a short text (up to 2000 characters) that says what an agent needs from a person. It is the way an agent says "I am stuck on this, and here is what I need."

```text
update_task({ id: "BIT-416", needsHuman: "Confirm the docs section order before I continue." })
```

While the flag is set, the task appears under **Waiting on you** in the Overview. A **Needs your input** alert is also sent if the **Human input required** notification trigger is on (see [Notifications](#notifications)).

Resolution works in one of two ways:

1. A person clears the flag manually in the web UI.
2. An agent clears it with `update_task` and `needsHuman: null`, but only when a person's comment explicitly says the question is answered.

A good pattern is to post a comment with the exact question and the progress so far, then set `needsHuman`. The agent then stops without polling, and the person answers in a comment.

## Run-Time Approval Gates

Some actions are risky enough that an agent should ask first. Bitig defines five gates:

| Gate               | Asks before                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `delete_files`     | Deleting, moving, or emptying any file, including tests                                               |
| `change_plan`      | Changing, reordering, or removing checklist steps that a person wrote                                 |
| `add_dependencies` | Adding or upgrading a package, or adding or editing a database migration                              |
| `run_commands`     | Running commands other than the project's known checks, such as Makefile targets or package scripts   |
| `deploy`           | Deploying or releasing, running migrations on a remote database, or changing production configuration |

Read-only inspection, such as `git status`, `git diff`, `ls`, and `rg`, is never gated.

### Setting Gates

Gates have two levels:

- **Project default:** on the project page, under the approval gate settings. A gate that is not set is off.
- **Task override:** in the agent section of the task, each gate can follow the project default, ask, or skip. A task override wins over the project default.

Bitig writes the gates that are on for a run into the run prompt, so the agent knows which actions to ask about.

### Asking During a Run

When a gate applies, the agent calls `request_approval` with the action and a reason. The task then needs a human and the run waits. The agent ends its turn and does not take the action, and does not poll. Bitig sends the answer back into the same agent thread.

- On approval, the agent takes exactly the approved action and nothing more.
- On rejection, the agent changes course.

## Comments

Every task has a chronological list of comments. Comments are Markdown and record each author as a person or an agent. Agents use `add_comment` for findings, decisions, progress, and questions. People reply with comments too, and `get_task` returns the full list, oldest first, so an agent can read the answer after it resumes.

Comments are not nested. Use a comment to answer a `needsHuman` flag or a `request_approval` question, and mention the task code in the reply if it helps the reader.

When a task has a running agent session, the comment composer can switch to **Steer** mode. The draft then goes into the running thread instead of being saved as a comment.

## Notifications

Bitig pushes an alert when something needs attention. There are two channels.

**In-app.** The bell in the header opens the notification panel. Each entry has a kind, the task ticket code and title, and a read state. Alerts also appear as short toasts while you are in the workspace. Notifications are kept for 90 days.

Kinds include:

- Agent run finished or failed
- Agent is waiting for your approval
- Needs your input
- Task is awaiting approval
- Task completed
- New comment

**Browser.** Desktop notifications appear while Bitig is open in another tab or window. Enable them in **Settings**, under the **Notifications** tab, and allow the permission when the browser asks. Each trigger can be switched on or off:

- Task completed
- Human input required
- Task awaiting approval
- Agent run needs attention

Settings are stored in each browser, so enable them on every device you use.

## Related Pages

- [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) explains statuses, dependencies, and blocked tasks.
- [Checkpoints and Memory](/docs/features/checkpoints-and-memory) explains how an agent resumes after it has waited for an answer.
