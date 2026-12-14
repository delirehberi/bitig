# Stuck run alerts (#BIT-289)

The live T3 activity poller detects stalled progress while a run is working. It
does not alert during approval waits or terminal states. Awaited background
work counts as live activity for idle detection. Alerts are advisory: no run is
automatically stopped or steered.

## Thresholds

Worker environment settings are validated at startup:

| Setting                    | Default | Meaning                                                                            |
| -------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `T3_STUCK_IDLE_MINUTES`    | 10      | Time without T3 activity before an idle alert (positive minutes)                   |
| `T3_STUCK_EDIT_LIMIT`      | 5       | Allow this many successful edits to one file per started checklist step            |
| `T3_STUCK_STEP_MINUTES`    | 10      | Minimum doing-step age before comparing with completed peers                       |
| `T3_STUCK_STEP_MULTIPLIER` | 3       | Doing-step age must exceed this multiple of the completed-step median (at least 2) |

Three consecutive failed executions of the same command trigger a command-loop
alert. A successful execution, a different command, or an unreadable command
breaks the streak. In-place updates and overlapping activity tails count once.
File-edit counts reset when the started checklist step changes. Slow-step
comparisons require completed, timed peers from the same run; the first step has
no peer baseline. For an even peer count, the upper middle duration is used.

## Persistence and controls

The existing milestone table's unique run/key constraint inserts each
`stuck:<reason>` only once, preserving its first evidence across retries,
reconnects, and process restarts. Other reasons and subsequent runs may alert
independently. Saved alerts restore amber live status after a poller restart.
Steer and Stop are available directly on the alert only while its run remains
the current working run; they use the existing authenticated run-control API.

Command and file identities are SHA-256 fingerprints, not raw arguments,
command output, or file contents. Milestones expose bounded status lines and
checklist step labels. Native terminal `command_execution`, `file_change`, and
`file_edit` items supply loop evidence; unsupported tools do not infer file edits
from arbitrary shell output. Only the bounded live activity tail is inspected,
not historical logs, so bursts exceeding that tail between polls can be missed.

BIT-217's fallback badge uses the same core idle predicate and ten-minute default
instead of maintaining a separate thirty-minute heuristic. Once live activity is
available, the worker's configured detector determines the amber status.

## Silent runs and Restart (BIT-393)

A working run is silent only after a successful live T3 read has confirmed it.
The five-minute cron reads each working run's thread for every organisation that
has one. A read that shows the thread idle for longer than ten minutes
(`DEFAULT_RUN_IDLE_MS`) sets `agent_runs.silent_since`. Awaited background work
counts as live activity, so a quiet test run is not silent. Pull-request watches
never count, and a background task explicitly marked not awaited does not either.
No browser tab needs to be open.

Stored times alone never make a run silent. `last_activity_at` is only a record of
the last T3 event the sweep saw, and it can be hours old for a run that has since
come back to life (for example an umbrella that was waiting on a child). Any read
that shows activity, and any state write, clears `silent_since`. Silence therefore
ends when the run leaves or re-enters `working`, and when T3 shows events again.
A run whose thread cannot be read is not marked silent, because it cannot be shown
to be dead.

Milestones are per silent period, not per run. The `stuck:idle` milestone key
includes the last T3 event that began the period (`stuck:idle:<since>`). Repeated
sweeps in one period hit the same key and record nothing new. A run that becomes
active and then goes silent again has a new last event, so it records a second
milestone. The live stuck detector uses the same key, so both paths dedupe each
other. Needs you lists a confirmed silent run as "Agent went silent" with a
"silent since" time, and it leaves Working now.

Restart is a person's action and never automatic. Before it interrupts anything,
it reads the thread live and returns 409 without interrupting if the thread is
not idle, has awaited background work, is no longer working, or cannot be read.
A stored `silent_since` alone is not enough. A refused restart changes nothing.
An accepted restart interrupts the dead turn and records a `resumed` milestone.
An umbrella first hands over its finished children's results, which resumes it
on the same thread. Otherwise the same thread gets a message to continue from the
latest checkpoint. The run keeps its ID, no second run is launched, and
`silent_since` is cleared.

## End reasons (BIT-459)

`agent_runs.end_reason` (`endReason` on an `AgentRun`) says why a run ended or went quiet:
`{ category, text, at }`. `text` is the thread's own last error or message, cut at 1,000
characters, and `at` is when Bitig read it. Code in `packages/core/src/domain/run-end-reason.ts`
picks the category:

- `quota`: a usage or rate limit, HTTP 429, or no credit.
- `auth`: the provider needs a sign-in or rejected the key (HTTP 401).
- `context_length`: the prompt no longer fits the model.
- `other`: any other error, and every run that ended or went quiet without an error. An
  agent's ordinary reply is never searched for error words.

It is stored when a thread read shows that the run ended, and when the cron confirms a run
silent. It stays while the run is `limited` and is cleared when the run works again or is
relaunched. T3 can list a turn that ended on a provider error as completed, so Bitig reads a
thread that newly ended before it stores the state. The run is `failed`, not `finished`, when
the turn's last word is an error event, or a message that is only a provider's error text.

Provider failover acts on the failure first. If it does not take the run over, and the run
belongs to an umbrella with children that still wait to start, the umbrella gets `needsHuman`
with the end reason.

## Stalled work (BIT-456)

A stall says that a task, a queue entry or a queue waits on something that no active run can
clear. Detection only stores and clears stalls. It never restarts, skips or removes anything.

It runs at the end of the five-minute cron, after the polls, failover and queue dispatch have
done what they can, and again after each stored run state change. `detectWorkStalls` in
`packages/core/src/domain/work-stall/` decides from one snapshot of the organisation.

### Reason codes

| Code                     | Subject       | Meaning                                                                     | Restart does                                   |
| ------------------------ | ------------- | --------------------------------------------------------------------------- | ---------------------------------------------- |
| `run_ended`              | `task`        | The task is in progress, but its run finished, failed or was stopped        | Continues the thread, or retries a lost launch |
| `run_silent`             | `task`        | A live read confirmed that the agent went silent                            | Same as the silent-run Restart above           |
| `host_offline`           | `task`        | The T3 host cannot be reached                                               | Continues the thread once the host answers     |
| `limit_without_retry`    | `task`        | A provider limit paused the run and no retry is scheduled, or it is overdue | Resumes the run now                            |
| `umbrella_missing_git`   | `task`        | A finished umbrella has waiting children but no clean Git metadata          | Asks the umbrella to report its Git metadata   |
| `umbrella_children_idle` | `task`        | An umbrella waits on child sessions, but none of them runs                  | Continues the umbrella's thread                |
| `dependency_stalled`     | `queue_entry` | The entry waits on a task that is itself stalled                            | Not offered: act on the dependency             |
| `dependency_not_started` | `queue_entry` | The entry waits on a task that nothing is set to start                      | Not offered                                    |
| `dependency_unmerged`    | `queue_entry` | A finished dependency waits for a merge, but its umbrella's run ended       | Not offered: act on the umbrella               |
| `queue_entry_failed`     | `queue_entry` | The entry failed, and its task has no run in progress                       | Queues the entry again                         |
| `host_not_connected`     | `queue_entry` | The project has no connected T3 host                                        | Not offered                                    |
| `host_sign_in_expired`   | `queue`       | The queue paused because the T3 sign-in expired                             | Resumes the queue                              |
| `queue_no_progress`      | `queue`       | Nothing in an active queue moved for `STALLED_QUEUE_MINUTES` (default 30)   | Runs the dispatcher again                      |

An umbrella is a task, so its subject is `task`. A started queue item is reported once, on its
task, with `queueEntryId` set.

These are not stalls: `needsHuman`, a pending approval, a run waiting for approval or paused by a
person, a dependency that progresses, running children, a provider limit whose retry time lies
ahead, and a full host while runs on it are live. A task that is in progress without any T3 run is
not flagged either, because Bitig cannot see whether a person is working on it.

Most codes wait for `STALLED_GRACE_MINUTES` (default 15) first, so the pause between two steps
does not count. Failed runs and entries, silent runs, finished umbrellas missing clean Git
metadata, and an expired sign-in are stored at once.

### Identity

`work_stalls` holds at most one open stall per subject. While the work stays stalled the row keeps
its `id` and `since`, even when its `code` or `reason` changes. `clearedAt` is set when the work
moves again, and a later stall of the same work gets a new `id`. One notification per `id` is
therefore one notification per stall. Each change is also sent as a `work_stall.updated` realtime
event.

### Routes

- `GET /api/work-stalls` lists the open stalls, oldest first. Each one has `taskCode`, `taskTitle`
  and the `actions` a person may take.
- `POST /api/work-stalls/:id/restart`, `/skip` and `/remove` apply one action and return the stall,
  with `clearedAt` set when it worked. They need the editor role.

Every action detects again first and returns 409 when the stall has cleared or does not offer the
action. Skip and remove stop an active run, close the queue entry as `skipped` or `cancelled`, and
return an in-progress task to `todo`. Remove is offered only for items that are in a queue.
