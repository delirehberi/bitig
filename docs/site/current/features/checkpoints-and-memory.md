---
title: Checkpoints and Memory
description: Save and resume step checkpoints, hand a task to the next role with a structured handoff, and search, read, and verify AI-curated project memory.
section: features
order: 40
summary: How agents keep progress across interruptions with checkpoints, pass work between roles with handoff packets, and reuse verified project knowledge through memory tools.
keywords:
  - checkpoints
  - resume
  - handoff
  - project memory
  - memory search
  - curation
  - vectorize
  - workers ai
---

Long agent runs get interrupted: a session ends, a machine restarts, or the run waits for a person. Bitig keeps three kinds of state so that the next run picks up where the last one stopped:

- **Checkpoints** record progress on one task, step by step.
- **Handoffs** record what one role finished and what the next role should do.
- **Project memory** keeps facts about the codebase that agents have verified, so they do not rediscover them every run.

## Step Checkpoints

A checkpoint is a snapshot of one step of a task's work. Agents save one after each meaningful step, using `save_checkpoint`:

| Field                                | Purpose                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------- |
| `taskId`                             | The task, by ID or ticket code such as `BIT-12`                                 |
| `stepIndex`                          | Zero-based step number. Saving the same index again overwrites that checkpoint. |
| `status`                             | `PENDING`, `IN_PROGRESS`, `WAITING_HUMAN_APPROVAL`, `COMPLETED`, or `FAILED`    |
| `stateSnapshot.summary`              | One short sentence, up to 500 characters                                        |
| `stateSnapshot.modifiedArtifacts`    | Files or other artifacts changed in this step                                   |
| `stateSnapshot.decisionsMade`        | Up to 20 decisions, each a short sentence                                       |
| `stateSnapshot.nextStepInstructions` | What the next run should do first, up to 4000 characters                        |
| `stateSnapshot.blockersOrErrors`     | Any blocker or error, as text or key-value data                                 |

A checkpoint records progress only. Saving one never changes the task's status, its approval state, or its `needsHuman` flag. A checkpoint cannot approve or unblock a task.

### Resuming

`resume_from_checkpoint` returns what an agent needs to continue:

- the task's goal and checklist
- the live gates: pending approval, `needsHuman`, and unfinished dependencies
- a bounded history of earlier steps
- the checkpoint to resume from, which is the latest one by default or the one at `stepIndex`

The gates come from the task as it is now, not from the saved snapshot. A resumed run must check them before acting. If the task is still waiting for approval or a person, the run stays stopped even though a checkpoint exists. For the same reason, `next_task` returns the latest checkpoint for the primary ungated task only.

If your MCP client does not expose `resume_from_checkpoint`, read the task with `get_task` and its comments instead.

## Structured Handoffs

When a role finishes its part of a task, it calls `handoff_task` with a handoff packet. The packet is validated against a strict schema:

- `status`: `done`, `blocked`, or `needs_review`
- `summary`: what was done
- `artifacts`: `branch`, `pr` (an `http` or `https` URL), and `files`
- `open_questions`: unresolved items for the next role
- `suggested_next_role`: the role slug the agent thinks should take over, or `null`
- `context_for_next`: what the next role needs to know
- `learnings`: candidate project-memory entries, each with a `kind`, a `title`, a `body`, and `anchors` (file paths or symbols the entry refers to)

`handoff_task` records the packet in the task history. It does not complete the task.

Whether the next role starts depends on the organisation's handoff setting:

- **Manual (default):** a person confirms the next role in the task details. A suggested role that the current role is not allowed to hand to is rejected.
- **Automatic:** Bitig's router picks the next role from the roles the current role may hand to.

Learnings from a handoff are sent to the curation queue described below.

## Project Memory

Project memory is a set of short entries about a project: architecture, conventions, decisions, gotchas, commands, glossary terms, and file maps. Entries come from the curation step, not from direct writes by agents, so each entry records where it came from: the task, the role, and the commit.

### How Entries Are Curated

1. An agent calls `handoff_task` with `learnings`.
2. The handoff is saved first. Bitig then queues a curation job on the memory queue (`bitig-memory-curation`). If the queue is unavailable, the handoff still succeeds and the failure is logged.
3. The curator reads the learnings and decides whether to create, update, or drop each candidate. A learning whose kind is not one of the memory kinds is saved as a `gotcha`, and its original kind is kept as a tag.
4. Each saved entry is embedded with the Workers AI model `@cf/baai/bge-m3` and stored in a Vectorize index for semantic search. Its text also goes into the D1 full-text index for keyword search.

### Reading Memory

Agents use three read tools. All of them are scoped to the current run's or task's project and role, so an agent only sees entries its role may read.

- **`memory_search`** runs a keyword search (D1 FTS5) and a semantic search (Vectorize) and merges the two result lists with reciprocal rank fusion. Each result shows the entry's status, so an entry marked `needs_verify` is visible as such.
- **`memory_get`** returns one entry in full, with its body, file anchors, status, and source metadata: `sourceTaskId`, `sourceRoleId`, and `sourceCommit`.
- **`memory_verify`** confirms that an entry still matches the code. It clears `needs_verify` and records `verified_at`. The caller needs at least the editor role.

### Verifying Entries

Memory goes stale as the code changes. An agent that reads an entry should check it against the code before relying on it:

- If the code matches the entry, call `memory_verify`.
- If the code contradicts the entry, do not verify it. Report the correction in the handoff's `learnings` so the curator updates the entry.

Only verify what you checked in the code. A verification is a claim that someone looked.

## Related Pages

- [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy) explains the statuses and dependencies that a resumed run must check.
- [Human in the Loop](/docs/features/human-in-the-loop) explains approval gates and `needsHuman`, which can stop a run between checkpoints.
- [Projects and Workspaces](/docs/features/projects-and-workspaces) explains the project that memory belongs to.
