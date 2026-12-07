import { pickAvailableModel, type AgentRun, type AgentRunProviderVisit } from "@bitig/core";
import { currentTime, isPlaced, reread, type FailoverDeps } from "./deps";
import { claimLease, executeLeasedContinuation } from "./execute";
import { leasePicked } from "./lease-picked";
import { loadPickInput } from "./picking";
import { selectionOf } from "./visits";

export interface ResumeLimitedRunNowResult {
  readonly run: AgentRun;
  readonly resumed: boolean;
  readonly message?: string | undefined;
}

interface Resume {
  readonly run: AgentRun;
  readonly target: AgentRunProviderVisit | undefined;
  readonly projectId: string;
  readonly now: number;
}

function notResumed(run: AgentRun, message: string): ResumeLimitedRunNowResult {
  return { run, resumed: false, message };
}

async function continueLeased(
  deps: FailoverDeps,
  run: AgentRun,
  { leased, now }: { leased: AgentRun | undefined; now: number },
): Promise<ResumeLimitedRunNowResult> {
  if (!leased) {
    return notResumed(
      await reread(deps, run),
      "The host is at its concurrency limit right now. Bitig will resume once a slot opens.",
    );
  }
  const continued = await executeLeasedContinuation(deps, leased, now);
  return continued.state === "working"
    ? { run: continued, resumed: true }
    : notResumed(continued, "Could not resume the run. Check the latest task comment for details.");
}

/** Every provider is still out: remember an earlier or later reset if the ledger names one. */
async function stillUnavailable(
  deps: FailoverDeps,
  run: AgentRun,
  { until, now }: { until: string | undefined; now: number },
): Promise<ResumeLimitedRunNowResult> {
  const updated =
    until && until !== run.resumeAt
      ? ((await deps.store.claimAgentRunFailover(run, { resumeAt: until }, now)) ?? (await reread(deps, run)))
      : run;
  return notResumed(
    updated,
    until
      ? `No eligible provider is available yet (next reset at ${until}).`
      : "No eligible provider is available right now.",
  );
}

async function resumeOnPickedModel(
  deps: FailoverDeps,
  { run, target, projectId, now }: Resume,
): Promise<ResumeLimitedRunNowResult> {
  if (!isPlaced(run)) return notResumed(run, "This run has no recorded host or model.");
  const pickInput = await loadPickInput(deps, run, projectId, now);
  if (!pickInput) {
    return notResumed(
      run,
      "The run's level is unknown, so Bitig cannot pick an equivalent model automatically. Use Continue on to choose a model.",
    );
  }
  const picked = pickAvailableModel({
    ...pickInput,
    ...(target ? { preferred: selectionOf(target) } : {}),
  });
  if (!picked.available) return stillUnavailable(deps, run, { until: picked.until, now });
  return continueLeased(deps, run, { leased: await leasePicked(deps, run, picked, now), now });
}

/** Why the task or an in-flight attempt rules out resuming, or the project to resume in. */
async function resumeEligibility(
  deps: FailoverDeps,
  run: AgentRun,
  now: number,
): Promise<{ projectId: string } | { refusal: string }> {
  const task = await deps.storage.getTask(run.taskId);
  if (task?.status !== "in_progress") return { refusal: "Only in-progress tasks can be resumed." };
  if (task.needsHuman) return { refusal: "Resolve the open human request on this task before resuming." };
  const target = run.providerHistory?.at(-1);
  if (target?.leasing && run.resumeAt && Date.parse(run.resumeAt) > now) {
    return { refusal: "A failover attempt is already in progress." };
  }
  return { projectId: task.projectId };
}

/**
 * Implements "Resume now" (#BIT-301): tries `pickAvailableModel` immediately for a paused run (or
 * executes a waiting transient retry immediately), ignoring `resumeAt > now`.
 */
export async function resumeLimitedRunNow(
  deps: FailoverDeps,
  run: AgentRun,
): Promise<ResumeLimitedRunNowResult> {
  if (run.state !== "limited") return notResumed(run, "This run is not paused or waiting to retry.");
  const now = currentTime(deps);
  const eligibility = await resumeEligibility(deps, run, now);
  if ("refusal" in eligibility) return notResumed(run, eligibility.refusal);

  const target = run.providerHistory?.at(-1);
  if (target && !target.leftAt) {
    return continueLeased(deps, run, { leased: await claimLease(deps, run, now), now });
  }
  return resumeOnPickedModel(deps, { run, target, projectId: eligibility.projectId, now });
}
