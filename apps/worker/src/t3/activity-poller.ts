import { isActiveAgentRunState, type AgentRun, type RealtimeEvent, type RunActivity } from "@bitig/core";
import type { ActivityReadout } from "./activity-read";

export const ACTIVITY_POLL_INTERVAL_MS = 2_500;
export const ACTIVITY_TTL_MS = 10 * 60_000;
const MAX_TRACKED_RUNS = 256;
const POLL_CONCURRENCY = 4;
type ActivityEvent = Extract<RealtimeEvent, { type: "agent_run.activity" }>;

interface TrackedRun {
  run: AgentRun;
  readonly controller: AbortController;
  expiresAt: number;
  emittedAt: number;
  key?: string;
  activity?: RunActivity;
}

export class RunActivityPoller {
  private readonly runs = new Map<string, TrackedRun>();
  private readonly ended = new Map<string, { updatedAt: string; expiresAt: number }>();

  constructor(private readonly deps: {
    readonly read: (run: AgentRun, signal: AbortSignal) => Promise<ActivityReadout>;
    readonly publish: (event: ActivityEvent) => void;
    readonly now: () => number;
  }) {}

  track(run: AgentRun): void {
    this.prune();
    const existing = this.runs.get(run.id);
    if (existing && Date.parse(run.updatedAt) < Date.parse(existing.run.updatedAt)) return;
    if (!isActiveAgentRunState(run.state) || run.state === "limited") {
      if (existing) existing.run = run;
      this.finish(run.id);
      return;
    }
    const ended = this.ended.get(run.id);
    if (ended && Date.parse(run.updatedAt) <= Date.parse(ended.updatedAt)) return;
    if (existing) {
      if (run.threadId !== existing.run.threadId || run.hostId !== existing.run.hostId) {
        this.finish(run.id);
        this.ended.delete(run.id);
        this.track(run);
        return;
      }
      existing.run = run;
      return;
    }
    if (this.runs.size >= MAX_TRACKED_RUNS) this.finish(this.runs.keys().next().value);
    this.ended.delete(run.id);
    this.runs.set(run.id, {
      run, controller: new AbortController(), expiresAt: this.deps.now() + ACTIVITY_TTL_MS,
      emittedAt: Number.NEGATIVE_INFINITY,
    });
  }

  get active(): boolean { return this.runs.size > 0; }

  snapshots(): ActivityEvent[] {
    return [...this.runs.values()].flatMap(({ run, activity }) => activity
      ? [{ type: "agent_run.activity", runId: run.id, taskId: run.taskId, activity }]
      : []);
  }

  async poll(): Promise<void> {
    this.prune();
    const entries = [...this.runs.values()];
    for (let offset = 0; offset < entries.length; offset += POLL_CONCURRENCY) {
      await Promise.all(entries.slice(offset, offset + POLL_CONCURRENCY).map((entry) => this.read(entry)));
    }
  }

  private async read(entry: TrackedRun): Promise<void> {
    if (this.runs.get(entry.run.id) !== entry) return;
    try {
      const readout = await this.deps.read(entry.run, entry.controller.signal);
      if (this.runs.get(entry.run.id) !== entry) return;
      if (!isActiveAgentRunState(readout.state)) {
        this.finish(entry.run.id);
        return;
      }
      const now = this.deps.now();
      entry.expiresAt = now + ACTIVITY_TTL_MS;
      const startedAt = entry.key === readout.key ? entry.activity?.startedAt : undefined;
      entry.key = readout.key;
      entry.activity = { ...readout.activity, startedAt: startedAt ?? readout.activity.startedAt };
      if (now - entry.emittedAt < ACTIVITY_POLL_INTERVAL_MS) return;
      entry.emittedAt = now;
      this.deps.publish({ type: "agent_run.activity", runId: entry.run.id, taskId: entry.run.taskId, activity: entry.activity });
    } catch (error) {
      if (!entry.controller.signal.aborted) console.warn("T3 activity polling failed", { runId: entry.run.id, error });
    }
  }

  private finish(runId: string | undefined): void {
    if (!runId) return;
    const entry = this.runs.get(runId);
    if (!entry) return;
    this.runs.delete(runId);
    entry.controller.abort();
    this.ended.set(runId, { updatedAt: entry.run.updatedAt, expiresAt: this.deps.now() + ACTIVITY_TTL_MS });
    if (this.ended.size > MAX_TRACKED_RUNS) {
      const oldest = this.ended.keys().next().value;
      if (oldest) this.ended.delete(oldest);
    }
    this.deps.publish({ type: "agent_run.activity", runId, taskId: entry.run.taskId, activity: null });
  }

  private prune(): void {
    const now = this.deps.now();
    for (const [runId, entry] of this.runs) if (entry.expiresAt <= now) this.finish(runId);
    for (const [runId, entry] of this.ended) if (entry.expiresAt <= now) this.ended.delete(runId);
  }
}
