import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Flag,
  Hand,
  ListChecks,
  ListRestart,
  MessageCircleWarning,
  ShieldCheck,
  ShieldQuestionMark,
  ShieldX,
  SkipForward,
  Check,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { RunMilestoneDetail, RunMilestoneKind } from "@bitig/core";
import { formatRunElapsed } from "../t3-run-usage";

const SHORT_SHA_LENGTH = 12;

export interface MilestoneView {
  readonly icon: LucideIcon;
  readonly iconClass: string;
  /** The one line shown while collapsed. */
  readonly line: string;
  /** Shown when expanded; a milestone with none cannot be expanded. */
  readonly more: readonly string[];
}

type Detail<K extends RunMilestoneKind> = Extract<RunMilestoneDetail, { kind: K }>;
type Renderers = { readonly [K in RunMilestoneKind]: (detail: Detail<K>) => MilestoneView };

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function firstLine(text: string): string {
  return text.split("\n", 1)[0] ?? text;
}

function planView(title: string, icon: LucideIcon, steps: readonly string[]): MilestoneView {
  return {
    icon,
    iconClass: "text-ink-2",
    line: `${title} · ${plural(steps.length, "step")}`,
    more: steps.map((step, index) => `${String(index + 1)}. ${step}`),
  };
}

function waitingView(title: string, icon: LucideIcon, text: string): MilestoneView {
  return { icon, iconClass: "text-accent-ink", line: `${title} · ${firstLine(text)}`, more: [text] };
}

/** A `blocked` milestone: a plain wait on a person, or an approval request and its answer (#BIT-288). */
function blockedView(detail: Detail<"blocked">): MilestoneView {
  const { approval } = detail;
  if (!approval) return waitingView("Blocked", Hand, detail.reason);
  const more = [`Why: ${approval.reason}`, ...(approval.gate ? [`Gate: ${approval.gate}`] : [])];
  const { decision } = approval;
  if (!decision) {
    return {
      icon: ShieldQuestionMark,
      iconClass: "text-accent-ink",
      line: `Approval needed · ${firstLine(approval.action)}`,
      more,
    };
  }
  const approved = decision.outcome === "approved";
  return {
    icon: approved ? ShieldCheck : ShieldX,
    iconClass: approved ? "text-ok" : "text-danger",
    line: `${approved ? "Approved" : "Rejected"} by ${decision.actor} · ${firstLine(approval.action)}`,
    more: [...more, ...(decision.note ? [`Note: ${decision.note}`] : [])],
  };
}

function checksView(detail: Detail<"checks_result">): MilestoneView {
  const failed = detail.status === "failed";
  const outcome = detail.summary === undefined ? detail.status : firstLine(detail.summary);
  return {
    icon: failed ? CircleX : CircleCheck,
    iconClass: failed ? "text-danger" : "text-ok",
    line: failed
      ? `${detail.command} failed${detail.summary === undefined ? "" : ` · ${outcome}`}`
      : `${detail.command} · ${outcome}`,
    more: detail.summary === undefined ? [] : [detail.summary],
  };
}

function summaryView(detail: Detail<"run_summary">): MilestoneView {
  const { diffStat } = detail;
  const changes = diffStat
    ? [`${plural(diffStat.filesChanged, "file")} +${String(diffStat.insertions)} −${String(diffStat.deletions)}`]
    : [];
  return {
    icon: Flag,
    iconClass: detail.state === "failed" ? "text-danger" : "text-ink-2",
    line: [`Run ${detail.state}`, ...changes, formatRunElapsed(detail.elapsedMs)].join(" · "),
    more: [
      ...(detail.branch ? [`Branch ${detail.branch}`] : []),
      ...(detail.headSha ? [`Commit ${detail.headSha.slice(0, SHORT_SHA_LENGTH)}`] : []),
      ...(detail.pullRequestUrls ?? []),
      ...(detail.changedPaths ?? []),
    ],
  };
}

const RENDERERS: Renderers = {
  stuck: (detail) => ({
    icon: TriangleAlert,
    iconClass: "text-amber-800 dark:text-amber-300",
    line: `Possibly stuck · ${detail.summary}`,
    more: detail.lines,
  }),
  steered: (detail) => waitingView(`Steered by ${detail.actor}`, SkipForward, detail.text),
  pause_requested: (detail) => ({
    icon: Hand,
    iconClass: "text-ink-2",
    line: `Stop after current step requested by ${detail.actor}`,
    more: [],
  }),
  resumed: (detail) => ({ icon: SkipForward, iconClass: "text-ink-2", line: `Resumed by ${detail.actor}`, more: [] }),
  stopped: (detail) => ({ icon: CircleX, iconClass: "text-ink-2", line: `Stopped by ${detail.actor}`, more: [] }),
  plan_set: (detail) => planView("Plan set", ListChecks, detail.steps),
  plan_changed: (detail) => planView("Plan changed", ListRestart, detail.steps),
  step_done: (detail) => ({
    icon: detail.skipped ? SkipForward : Check,
    iconClass: detail.skipped ? "text-ink-3" : "text-ok",
    line: `Step ${String(detail.index)}/${String(detail.total)} ${detail.skipped ? "skipped" : "done"} · ${detail.text}`,
    more: detail.note === undefined ? [] : [detail.note],
  }),
  checks_result: checksView,
  blocked: blockedView,
  question: (detail) => waitingView("Question", CircleHelp, detail.question),
  checkpoint: (detail) => ({
    icon: Check,
    iconClass: "text-ink-2",
    line: `Checkpoint · ${firstLine(detail.summary)}`,
    more: [`Step index ${String(detail.stepIndex)} · ${detail.status}`, detail.summary],
  }),
  turn_nudge: (detail) => ({
    icon: MessageCircleWarning,
    iconClass: detail.phase === "escalated" ? "text-amber-800 dark:text-amber-300" : "text-ink-2",
    line: detail.phase === "escalated" ? "Turn reminder escalated" : "Turn reminder sent",
    more: [`Turn ended at ${detail.turnCompletedAt}`],
  }),
  run_summary: summaryView,
};

export function milestoneView(detail: RunMilestoneDetail): MilestoneView {
  // The map is keyed by kind, so the renderer picked always matches the detail passed to it.
  const render = RENDERERS[detail.kind] as (value: RunMilestoneDetail) => MilestoneView;
  return render(detail);
}
