import { type AgentRun, isActiveAgentRunState, type RealtimeEvent, type RunActivity, type RunStuck } from "@bitig/core";
import type { ActivityReadout } from "./activity-read";
import { StuckDetector } from "./stuck-detector";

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
  readonly detector: StuckDetector;
  readonly alerted: Set<RunStuck["reason"]>;
}

function isPolledState(state: AgentRun["state"]): boolean {
  return isActiveAgentRunState(state) && state !== "limited";
}

function isSameThread(left: AgentRun, right: AgentRun): boolean {
  return left.threadId === right.threadId && left.hostId === right.hostId;
}

/** The activity T3 reported; one that continues keeps the start time it was first seen with. */
function nextActivity({ key, activity }: TrackedRun, readout: ActivityReadout): RunActivity {
  const startedAt = key === readout.key ? activity?.startedAt : undefined;
  return { ...readout.activity, startedAt: startedAt ?? readout.activity.startedAt };
}

export class RunActivityPoller {
  private readonly runs = new Map<string, TrackedRun>();
  private readonly ended = new Map<string, { updatedAt: string; expiresAt: number }>();

  constructor(
    private readonly deps: {
      readonly read: (run: AgentRun, signal: AbortSignal) => Promise<ActivityReadout>;
      readonly publish: (event: ActivityEvent) => void;
      readonly now: () => number;
      readonly alert?: (run: AgentRun, alert: RunStuck, signal: AbortSignal) => Promise<void>;
    },
  ) {}

  track(run: AgentRun): void {
    this.prune();
    const existing = this.runs.get(run.id);
    if (existing && Date.parse(run.updatedAt) < Date.parse(existing.run.updatedAt)) return;
    if (!isPolledState(run.state)) {
      if (existing) existing.run = run;
      this.finish(run.id);
      return;
    }
    const ended = this.ended.get(run.id);
    if (ended && Date.parse(run.updatedAt) <= Date.parse(ended.updatedAt)) return;
    if (existing && isSameThread(existing.run, run)) {
      existing.run = run;
      return;
    }
    this.finish(existing?.run.id);
    this.start(run);
  }

  private start(run: AgentRun): void {
    if (this.runs.size >= MAX_TRACKED_RUNS) this.finish(this.runs.keys().next().value);
    this.ended.delete(run.id);
    this.runs.set(run.id, {
      run,
      controller: new AbortController(),
      expiresAt: this.deps.now() + ACTIVITY_TTL_MS,
      emittedAt: Number.NEGATIVE_INFINITY,
      detector: new StuckDetector(),
      alerted: new Set(),
    });
  }

  get active(): boolean {
    return this.runs.size > 0;
  }

  snapshots(): ActivityEvent[] {
    return [...this.runs.values()].flatMap(({ run, activity }) =>
      activity ? [{ type: "agent_run.activity", runId: run.id, taskId: run.taskId, activity }] : [],
    );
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
      entry.activity = nextActivity(entry, readout);
      entry.key = readout.key;
      await this.detect(entry, readout, now);
      if (this.runs.get(entry.run.id) !== entry) return;
      if (now - entry.emittedAt < ACTIVITY_POLL_INTERVAL_MS) return;
      entry.emittedAt = now;
      this.deps.publish({
        type: "agent_run.activity",
        runId: entry.run.id,
        taskId: entry.run.taskId,
        activity: entry.activity,
      });
    } catch (error) {
      if (!entry.controller.signal.aborted) console.warn("T3 activity polling failed", { runId: entry.run.id, error });
    }
  }

  private async detect(entry: TrackedRun, readout: ActivityReadout, now: number): Promise<void> {
    const alerts = entry.detector.inspect(readout, entry.run.startedAt, now);
    const stuck = alerts.at(-1);
    if (stuck && entry.activity) entry.activity = { ...entry.activity, stuck };
    for (const alert of alerts) {
      if (entry.alerted.has(alert.reason) || entry.controller.signal.aborted) continue;
      await this.deps.alert?.(entry.run, alert, entry.controller.signal);
      entry.alerted.add(alert.reason);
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
