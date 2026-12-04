import { DEFAULT_RUN_IDLE_MS, isRunIdle, type ChecklistItem, type RunStuck } from "@bitig/core";
import type { ActivityReadout } from "./activity-read";
import type { StuckEvent } from "./stuck-events";

const FAILURE_LIMIT = 3;
const MAX_SEEN_EVENTS = 512;
const MAX_EDIT_FILES = 256;
const EVIDENCE_LIMIT = 3;
export const DEFAULT_STUCK_THRESHOLDS: StuckThresholds = {
  idleMs: DEFAULT_RUN_IDLE_MS, editLimit: 5, stepMinMs: DEFAULT_RUN_IDLE_MS, stepMultiplier: 3,
};

export interface StuckThresholds {
  readonly idleMs: number;
  readonly editLimit: number;
  readonly stepMinMs: number;
  readonly stepMultiplier: number;
}

export class StuckDetector {
  private readonly seen = new Set<string>();
  private readonly edits = new Map<string, number>();
  private readonly alerts = new Map<RunStuck["reason"], RunStuck>();
  private failures: StuckEvent[] = [];
  private step: string | undefined;

  inspect(readout: ActivityReadout, startedAt: string, now: number): RunStuck[] {
    if (readout.state !== "working" || !readout.detection) return [];
    const { checklist, thresholds, events } = readout.detection;
    const current = checklist.find((item) => !item.done && item.startedAt);
    const step = current?.startedAt ? `${current.text}:${current.startedAt}` : undefined;
    if (this.step !== step) this.edits.clear();
    this.step = step;
    const found: RunStuck[] = [];
    for (const event of events.toSorted((left, right) => Date.parse(left.at) - Date.parse(right.at))) {
      if (this.seen.has(event.id) || Date.parse(event.at) < Date.parse(startedAt)) continue;
      this.seen.add(event.id);
      if (this.seen.size > MAX_SEEN_EVENTS) this.seen.delete(this.seen.values().next().value ?? "");
      const alert = this.inspectEvent(event, current, thresholds);
      if (alert) found.push(alert);
    }
    if (isRunIdle(readout.state, readout.activity.lastEventAt, now, thresholds.idleMs)) {
      found.push({ reason: "idle", summary: "No T3 events while the run is running",
        lines: [`Last event: ${readout.activity.lastEventAt}`, readout.activity.label] });
    }
    const slow = slowStep(checklist, { startedAt, now, thresholds });
    if (slow) found.push(slow);
    for (const alert of found) if (!this.alerts.has(alert.reason)) this.alerts.set(alert.reason, alert);
    return [...this.alerts.values()];
  }

  private inspectEvent(event: StuckEvent, step: ChecklistItem | undefined, thresholds: StuckThresholds): RunStuck | undefined {
    if (event.kind === "command") {
      if (!event.failed) { this.failures = []; return undefined; }
      this.failures = this.failures.at(-1)?.identity === event.identity ? [...this.failures, event].slice(-FAILURE_LIMIT) : [event];
      if (this.failures.length < FAILURE_LIMIT) return undefined;
      return { reason: "command_loop", summary: "The same command failed three times in a row",
        lines: this.failures.map((failure) => `${failure.at} · command failed (${failure.identity.slice(0, 12)})`) };
    }
    if (!step?.startedAt || Date.parse(event.at) < Date.parse(step.startedAt)) return undefined;
    if (event.failed) return undefined;
    if (!this.edits.has(event.identity) && this.edits.size >= MAX_EDIT_FILES) return undefined;
    const count = (this.edits.get(event.identity) ?? 0) + 1;
    this.edits.set(event.identity, count);
    if (count <= thresholds.editLimit) return undefined;
    return { reason: "edit_loop", summary: "The same file is being edited repeatedly within one plan step",
      lines: [`${event.at} · ${String(count)} edits to file ${event.identity.slice(0, 12)}`, `Step: ${step.text.slice(0, 180)}`] };
  }
}

function slowStep(checklist: readonly ChecklistItem[], input: {
  readonly startedAt: string; readonly now: number; readonly thresholds: StuckThresholds;
}): RunStuck | undefined {
  const current = checklist.find((item) => !item.done && item.startedAt);
  if (!current?.startedAt || Date.parse(current.startedAt) < Date.parse(input.startedAt)) return undefined;
  const durations = checklist.flatMap((item) => item.done && item.startedAt && item.completedAt
    && Date.parse(item.startedAt) >= Date.parse(input.startedAt)
    ? [Date.parse(item.completedAt) - Date.parse(item.startedAt)] : []).filter((duration) => duration > 0).sort((left, right) => left - right);
  const median = durations[Math.floor(durations.length / 2)];
  if (!median) return undefined;
  const elapsed = input.now - Date.parse(current.startedAt);
  if (elapsed <= Math.max(input.thresholds.stepMinMs, median * input.thresholds.stepMultiplier)) return undefined;
  return { reason: "slow_step", summary: "The doing plan step is taking far longer than completed steps",
    lines: [`Step: ${current.text.slice(0, 180)}`, `Doing for ${String(Math.floor(elapsed / 60_000))} minutes`,
      `Completed-step median: ${String(Math.round(median / 1_000))} seconds`].slice(-EVIDENCE_LIMIT) };
}
