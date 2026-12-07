import { isRunEndState, type AgentRun, type RunMilestone } from "@bitig/core";

/** One run's milestones with what its collapsible header shows (#BIT-285). */
export interface RunGroup {
  readonly runId: string;
  readonly model?: string | undefined;
  readonly startedAt: string;
  /** Absent while the run is in progress. */
  readonly endedAt?: string | undefined;
  readonly durationMs: number;
  readonly lastEventAt: string;
  /** Newest first, like the rest of the timeline. */
  readonly milestones: readonly RunMilestone[];
}

function latest(timestamps: readonly string[]): string {
  return timestamps.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

function computeGroupEndedAt(
  milestones: readonly RunMilestone[],
  first: RunMilestone,
  summary: RunMilestone | undefined,
  inProgress: boolean,
): string | undefined {
  if (inProgress) return undefined;
  // The summary can be refreshed long after the run ended, so its creation marks the end.
  return latest([
    summary?.createdAt ?? first.runStartedAt,
    ...milestones.filter((milestone) => milestone !== summary).map((milestone) => milestone.updatedAt),
  ]);
}

function summaryElapsedMs(summary: RunMilestone | undefined, inProgress: boolean): number | undefined {
  if (inProgress || summary?.detail.kind !== "run_summary") return undefined;
  return summary.detail.elapsedMs;
}

function toGroup(milestones: readonly RunMilestone[], first: RunMilestone, run: AgentRun | null, now: Date): RunGroup {
  const newestFirst = [...milestones].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const newest = newestFirst[0] ?? first;
  const current = run?.id === first.runId ? run : undefined;
  const inProgress = current !== undefined && !isRunEndState(current.state);
  const summary = milestones.find((milestone) => milestone.detail.kind === "run_summary");
  const endedAt = computeGroupEndedAt(milestones, first, summary, inProgress);
  const until = endedAt === undefined ? now.getTime() : Date.parse(endedAt);
  const durationMs = summaryElapsedMs(summary, inProgress) ?? Math.max(0, until - Date.parse(first.runStartedAt));
  return {
    runId: first.runId,
    model: newest.runModel ?? current?.model,
    startedAt: first.runStartedAt,
    endedAt,
    durationMs,
    lastEventAt: newest.updatedAt,
    milestones: newestFirst,
  };
}

export function groupRunMilestones(
  milestones: readonly RunMilestone[],
  run: AgentRun | null,
  now: Date,
): RunGroup[] {
  const byRun = new Map<string, [RunMilestone, ...RunMilestone[]]>();
  for (const milestone of milestones) {
    const existing = byRun.get(milestone.runId);
    if (existing) existing.push(milestone);
    else byRun.set(milestone.runId, [milestone]);
  }
  return [...byRun.values()].map((list) => toGroup(list, list[0], run, now));
}

/** Whether a timeline entry at `timestamp` happened during one of these runs. */
export function isDuringRun(groups: readonly RunGroup[], timestamp: string): boolean {
  const at = Date.parse(timestamp);
  return groups.some(
    (group) => at >= Date.parse(group.startedAt) && (group.endedAt === undefined || at <= Date.parse(group.endedAt)),
  );
}
