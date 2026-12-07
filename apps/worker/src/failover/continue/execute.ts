import type { AgentRun, AgentRunProviderVisit } from "@bitig/core";
import { relaunch, switchOrRelaunch } from "../relaunch";
import { CONTINUATION_LEASE_MS } from "./constants";
import { iso, requireHuman, reread, type FailoverDeps } from "./deps";
import { continuedComment, sendPrompt, type ContinuationKind } from "./messages";
import { describeLeaving, label } from "./stop";
import { clearLease, selectionOf, withLease } from "./visits";

interface Step {
  readonly leased: AgentRun;
  readonly history: readonly AgentRunProviderVisit[];
  readonly target: AgentRunProviderVisit;
  readonly switching: boolean;
  readonly kind: ContinuationKind;
  readonly stopMessage: string;
  readonly clientRequestId: string;
  readonly manual: boolean;
}

function stopMessageFor(previous: AgentRunProviderVisit | undefined, manual: boolean): string {
  if (previous?.leftReason) return describeLeaving(previous, previous.leftReason);
  return manual ? "a person chose to continue on this model" : "a provider error";
}

function planStep(leased: AgentRun, target: AgentRunProviderVisit, manual: boolean): Step {
  const history = leased.providerHistory ?? [];
  const switching = target.providerInstanceId !== leased.providerInstanceId || target.model !== leased.model;
  const sameModelKind = target.retriedAt ? "retry" : "resume";
  return {
    leased,
    history,
    target,
    switching,
    kind: switching ? "switch" : sameModelKind,
    stopMessage: stopMessageFor(history.at(-2), manual),
    clientRequestId: `failover:${leased.id}:${String(history.length)}:${String(Date.parse(target.retriedAt ?? target.startedAt))}`,
    manual,
  };
}

/** Sends the step to the host; resolves to the replacement run when it had to be relaunched. */
async function deliver(deps: FailoverDeps, step: Step, now: number): Promise<AgentRun | undefined> {
  const { leased, target, stopMessage, clientRequestId } = step;
  const request = { target, selection: selectionOf(target), stopMessage, clientRequestId };
  if (target.freshSession && !target.sessionId) {
    return relaunch(deps, leased, request, now);
  }
  if (step.switching) {
    const replacement = await switchOrRelaunch(deps, leased, request, now);
    if (replacement) return replacement;
  }
  await deps.runtime.send(
    { hostId: leased.hostId, sessionId: leased.threadId },
    {
      prompt: sendPrompt(step.kind, stopMessage),
      // Stable per step, so repeating a step after an expired lease never posts the message twice.
      clientRequestId,
    },
  );
  return undefined;
}

async function failStep(deps: FailoverDeps, step: Step, error: unknown, now: number): Promise<AgentRun> {
  const { leased, target } = step;
  const detail = error instanceof Error ? error.message : String(error);
  await requireHuman(
    deps,
    leased.taskId,
    `Bitig could not continue the run${step.switching ? ` on ${label(target)}` : ""}: ${detail.replace(/\.$/, "")}. ` +
      "Check the thread, then resume the task.",
  );
  return (
    (await deps.store.claimAgentRunFailover(
      leased,
      { state: "failed", resumeAt: null, providerHistory: clearLease(step.history) },
      now,
    )) ?? reread(deps, leased)
  );
}

async function finishStep(deps: FailoverDeps, step: Step, now: number): Promise<AgentRun> {
  const { leased, target } = step;
  const switched = {
    selection: selectionOf(target),
    ...(target.levelKey ? { levelKey: target.levelKey } : {}),
  };
  const working = await deps.store.claimAgentRunFailover(
    leased,
    {
      state: "working",
      resumeAt: null,
      providerHistory: clearLease(step.history),
      ...(step.switching ? switched : {}),
    },
    now,
  );
  await deps.storage.addComment({
    taskId: leased.taskId,
    authorType: "agent",
    author: deps.commentAuthor,
    body: continuedComment(target, step),
  });
  return working ?? reread(deps, leased);
}

/**
 * Executes a continuation step whose lease (and host concurrency slot) has already been claimed.
 * On completion or failure the lease flag and `resumeAt` are cleared.
 */
export async function executeLeasedContinuation(
  deps: FailoverDeps,
  leased: AgentRun,
  now: number,
  options?: { manual?: boolean | undefined },
): Promise<AgentRun> {
  const target = leased.providerHistory?.at(-1);
  if (!target) return leased;
  const step = planStep(leased, target, Boolean(options?.manual));
  try {
    const replacement = await deliver(deps, step, now);
    if (replacement) return replacement;
  } catch (error) {
    return failStep(deps, step, error, now);
  }
  return finishStep(deps, step, now);
}

/** Claims the continuation lease and a host slot for the run's last visit; `undefined` when refused. */
export async function claimLease(deps: FailoverDeps, run: AgentRun, now: number): Promise<AgentRun | undefined> {
  return deps.store.claimAgentRunFailover(
    run,
    {
      resumeAt: iso(now + CONTINUATION_LEASE_MS),
      providerHistory: withLease(run.providerHistory ?? []),
      requireHostSlot: true,
    },
    now,
  );
}

/**
 * Acquires a host concurrency slot and short continuation lease, then sends the continuation the
 * run's last provider visit stands for (#BIT-299, #BIT-300). If the host is at capacity, the run
 * stays `limited` so the next poll retries once a slot frees.
 */
export async function performContinuation(deps: FailoverDeps, run: AgentRun, now: number): Promise<AgentRun> {
  if ((run.providerHistory ?? []).length === 0) return run;
  const leased = await claimLease(deps, run, now);
  if (!leased) return reread(deps, run);
  return executeLeasedContinuation(deps, leased, now);
}
