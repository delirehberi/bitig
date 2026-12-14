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
