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
