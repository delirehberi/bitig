import type { AgentRunProviderVisit, PickAvailableModelResult, T3ModelSelection } from "@bitig/core";
import { iso, type PlacedRun } from "./deps";

export function selectionOf(visit: AgentRunProviderVisit): T3ModelSelection {
  return {
    providerInstanceId: visit.providerInstanceId,
    model: visit.model,
    ...(visit.options ? { options: visit.options.map((option) => ({ ...option })) } : {}),
  };
}

export function baseline(
  headSha: string | null | undefined,
  checkpointAt: string | undefined,
): Partial<AgentRunProviderVisit> {
  return { ...(headSha ? { headSha } : {}), ...(checkpointAt ? { checkpointAt } : {}) };
}

/** The run's provider history, seeded with the provider it launched on. */
export function historyOf(run: PlacedRun): AgentRunProviderVisit[] {
  if (run.providerHistory) return run.providerHistory.map((visit) => ({ ...visit }));
  return [
    {
      providerInstanceId: run.providerInstanceId,
      model: run.model,
      ...(run.modelOptions ? { options: run.modelOptions.map((option) => ({ ...option })) } : {}),
      ...(run.levelKey ? { levelKey: run.levelKey } : {}),
      startedAt: run.startedAt,
    },
  ];
}

/** A new checkpoint step or a new head commit since the visit's baseline. */
export function madeProgress(
  visit: AgentRunProviderVisit,
  headSha: string | null | undefined,
  checkpointAt: string | undefined,
): boolean {
  if (headSha && headSha !== visit.headSha) return true;
  if (!checkpointAt) return false;
  return !visit.checkpointAt || Date.parse(checkpointAt) > Date.parse(visit.checkpointAt);
}

/** The visit a picked model starts, with the run's current progress as its baseline. */
export function nextVisit(
  picked: Extract<PickAvailableModelResult, { available: true }>,
  now: number,
  headSha: string | null | undefined,
  checkpointAt: string | undefined,
): AgentRunProviderVisit {
  const options = picked.selection.options;
  return {
    providerInstanceId: picked.selection.providerInstanceId,
    model: picked.selection.model,
    ...(options && options.length > 0 ? { options: options.map((option) => ({ ...option })) } : {}),
    levelKey: picked.levelKey,
    startedAt: iso(now),
    ...baseline(headSha, checkpointAt),
  };
}

export function withoutLease(visit: AgentRunProviderVisit): AgentRunProviderVisit {
  const copy: { -readonly [K in keyof AgentRunProviderVisit]: AgentRunProviderVisit[K] } = { ...visit };
  delete copy.leasing;
  return copy;
}

/** Marks the last visit as holding an in-flight continuation lease (occupies a host slot until `resumeAt`). */
export function withLease(history: readonly AgentRunProviderVisit[]): AgentRunProviderVisit[] {
  return history.map((visit, index) => {
    const clean = withoutLease(visit);
    return index === history.length - 1 ? { ...clean, leasing: true } : clean;
  });
}

/** Strips the in-flight continuation lease flag once the step finishes or fails. */
export function clearLease(history: readonly AgentRunProviderVisit[] | undefined): AgentRunProviderVisit[] | undefined {
  if (!history) return undefined;
  return history.map(withoutLease);
}
