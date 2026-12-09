/**
 * Run milestones (#BIT-285): the few events of an agent run worth keeping in a task's timeline.
 * Commands, edits and narration are never saved. A run keeps one milestone per
 * `runMilestoneKey`, so saving the same thing again (a re-run check, a newer checkpoint)
 * replaces it with the latest result.
 */
import { z } from "zod";
import { ChecklistSchema, CheckpointStatusSchema, IdSchema, NeedsHumanSchema, TimestampSchema } from "./schemas";
import { ApprovalMilestoneSchema } from "./approval-gates";
import { AgentRunUsageSchema, T3GitMetadataSchema } from "./t3";
import type { Checkpoint, ChecklistItem } from "./types";
import { RunStuckSchema } from "./run-stuck";

const CHECK_STATUSES = ["passed", "failed"] as const;
const CHECK_COMMAND_MAX = 200;
const CHECK_SUMMARY_MAX = 2000;
const RUN_MILESTONE_NOTE_MAX = 2000;
const RUN_END_STATES = ["finished", "failed", "stopped"] as const;
export type RunEndState = (typeof RUN_END_STATES)[number];

export function isRunEndState(state: string): state is RunEndState {
  return (RUN_END_STATES as readonly string[]).includes(state);
}

const PlanTextsSchema = z.array(ChecklistSchema.element.shape.text).min(1).max(200);
const CheckCommandSchema = z.string().trim().min(1).max(CHECK_COMMAND_MAX);
const CheckSummarySchema = z.string().trim().min(1).max(CHECK_SUMMARY_MAX);
const CheckStatusSchema = z.enum(CHECK_STATUSES);

export const RunMilestoneDetailSchema = z.discriminatedUnion("kind", [
  RunStuckSchema.extend({ kind: z.literal("stuck") }),
  z.strictObject({
    kind: z.literal("steered"),
    requestId: z.uuid(),
    actor: z.string().min(1),
    text: z.string().trim().min(1).max(RUN_MILESTONE_NOTE_MAX),
  }),
  z.strictObject({ kind: z.literal("pause_requested"), requestId: z.uuid(), actor: z.string().min(1) }),
  z.strictObject({ kind: z.literal("resumed"), requestId: z.uuid(), actor: z.string().min(1) }),
  z.strictObject({ kind: z.literal("stopped"), requestId: z.uuid(), actor: z.string().min(1) }),
  z.strictObject({ kind: z.literal("plan_set"), steps: PlanTextsSchema }),
  z.strictObject({ kind: z.literal("plan_changed"), steps: PlanTextsSchema }),
  z.strictObject({
    kind: z.literal("step_done"),
    /** 1-based position in the plan when the step finished. */
    index: z.number().int().positive(),
    total: z.number().int().positive(),
    text: ChecklistSchema.element.shape.text,
    skipped: z.literal(true).exactOptional(),
    note: z.string().trim().min(1).max(RUN_MILESTONE_NOTE_MAX).exactOptional(),
  }),
  z.strictObject({
    kind: z.literal("checks_result"),
    command: CheckCommandSchema,
    status: CheckStatusSchema,
    summary: CheckSummarySchema.exactOptional(),
  }),
  z.strictObject({
    kind: z.literal("blocked"),
    reason: NeedsHumanSchema,
    /** Set when the run asked for approval through `request_approval` (#BIT-288). */
    approval: ApprovalMilestoneSchema.exactOptional(),
  }),
  z.strictObject({ kind: z.literal("question"), question: NeedsHumanSchema }),
  z.strictObject({
    kind: z.literal("checkpoint"),
    checkpointId: IdSchema,
    stepIndex: z.number().int().nonnegative(),
    status: CheckpointStatusSchema,
    summary: z.string().max(500),
  }),
  z.strictObject({
    kind: z.literal("turn_nudge"),
    phase: z.enum(["nudged", "escalated"]),
    progressKey: z.string().trim().min(1).max(100),
    turnCompletedAt: TimestampSchema,
  }),
  z.strictObject({
    kind: z.literal("run_summary"),
    state: z.enum(RUN_END_STATES),
    elapsedMs: AgentRunUsageSchema.shape.elapsedMs.unwrap(),
    diffStat: T3GitMetadataSchema.shape.diffStat.unwrap().unwrap().exactOptional(),
    changedPaths: T3GitMetadataSchema.shape.changedPaths.unwrap().unwrap().exactOptional(),
    branch: z.string().min(1).exactOptional(),
    headSha: z.string().min(1).exactOptional(),
    pullRequestUrls: T3GitMetadataSchema.shape.pullRequestUrls.unwrap().exactOptional(),
  }),
]);
export type RunMilestoneDetail = z.output<typeof RunMilestoneDetailSchema>;
export type RunMilestoneKind = RunMilestoneDetail["kind"];

export const RunMilestoneSchema = z.strictObject({
  id: IdSchema,
  taskId: IdSchema,
  runId: IdSchema,
  /** Snapshot of the run, kept because a relaunch replaces the task's run record. */
  runStartedAt: TimestampSchema,
  runModel: z.string().min(1).exactOptional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  detail: RunMilestoneDetailSchema,
});
export type RunMilestone = z.output<typeof RunMilestoneSchema>;

export const RunMilestoneListSchema = z.array(RunMilestoneSchema);

export const ReportChecksInputSchema = z.strictObject({
  task: z.string().trim().min(1),
  command: CheckCommandSchema,
  status: CheckStatusSchema,
  summary: CheckSummarySchema.exactOptional(),
});
export type ReportChecksInput = z.output<typeof ReportChecksInputSchema>;

/** The key of the `blocked` milestone an approval request keeps (#BIT-288). */
export function approvalMilestoneKey(approvalId: string): string {
  return `blocked:approval:${approvalId}`;
}

/** An idle stuck milestone is keyed by the silent period it began in (BIT-393); other reasons by reason alone. */
function stuckMilestoneKey(detail: Extract<RunMilestoneDetail, { kind: "stuck" }>): string {
  const base = `stuck:${detail.reason}`;
  return detail.since === undefined ? base : `${base}:${detail.since}`;
}

function turnNudgeMilestoneKey(detail: Extract<RunMilestoneDetail, { kind: "turn_nudge" }>): string {
  return `${detail.kind}:${detail.phase}:${detail.progressKey}`;
}

function blockedMilestoneKey(detail: Extract<RunMilestoneDetail, { kind: "blocked" }>): string {
  return detail.approval ? approvalMilestoneKey(detail.approval.id) : `${detail.kind}:${detail.reason}`;
}

function requestMilestoneKey(
  detail: Extract<RunMilestoneDetail, { kind: "steered" | "pause_requested" | "resumed" | "stopped" }>,
): string {
  return `${detail.kind}:${detail.requestId}`;
}

function tryRequestMilestoneKey(detail: RunMilestoneDetail): string | undefined {
  switch (detail.kind) {
    case "steered":
    case "pause_requested":
    case "resumed":
    case "stopped":
      return requestMilestoneKey(detail);
    default:
      return undefined;
  }
}

function progressMilestoneKey(
  detail: Extract<RunMilestoneDetail, { kind: "step_done" | "checks_result" | "question" | "turn_nudge" | "blocked" }>,
): string {
  switch (detail.kind) {
    case "step_done":
      return `${detail.kind}:${detail.text}`;
    case "checks_result":
      return `${detail.kind}:${detail.command}`;
    case "blocked":
      return blockedMilestoneKey(detail);
    case "question":
      return `${detail.kind}:${detail.question}`;
    case "turn_nudge":
      return turnNudgeMilestoneKey(detail);
  }
}

function tryProgressMilestoneKey(detail: RunMilestoneDetail): string | undefined {
  switch (detail.kind) {
    case "step_done":
    case "checks_result":
    case "blocked":
    case "question":
    case "turn_nudge":
      return progressMilestoneKey(detail);
    default:
      return undefined;
  }
}

/** The identity of a milestone within its run; saving the same key again replaces it. */
export function runMilestoneKey(detail: RunMilestoneDetail): string {
  if (detail.kind === "stuck") return stuckMilestoneKey(detail);
  return tryRequestMilestoneKey(detail) ?? tryProgressMilestoneKey(detail) ?? detail.kind;
}

export interface SkippedStep {
  /** 0-based position of the step marked skipped. */
  readonly index: number;
  readonly note?: string | undefined;
}

function samePlan(before: readonly ChecklistItem[], after: readonly ChecklistItem[]): boolean {
  return before.length === after.length && before.every((item, i) => item.text === after[i]?.text);
}

function stepDone(
  item: ChecklistItem,
  index: number,
  total: number,
  skipped: SkippedStep | undefined,
): RunMilestoneDetail {
  const detail: RunMilestoneDetail = { kind: "step_done", index: index + 1, total, text: item.text };
  if (skipped?.index !== index) return detail;
  const note = skipped.note?.slice(0, RUN_MILESTONE_NOTE_MAX);
  return { ...detail, skipped: true, ...(note ? { note } : {}) };
}

/**
 * The plan milestones of one checklist edit: the plan being written (`plan_set`) or reshaped
 * (`plan_changed`), and every step that became done.
 */
export function planMilestones(
  before: readonly ChecklistItem[] | undefined,
  after: readonly ChecklistItem[] | undefined,
  skipped?: SkippedStep,
): RunMilestoneDetail[] {
  const previous = before ?? [];
  const next = after ?? [];
  if (next.length === 0) return [];
  const steps = next.map((item) => item.text);
  if (previous.length === 0) return [{ kind: "plan_set", steps }];
  const wasDone = new Set(previous.filter((item) => item.done).map((item) => item.text));
  const finished = next.flatMap((item, index) =>
    item.done && !wasDone.has(item.text) ? [stepDone(item, index, next.length, skipped)] : [],
  );
  return samePlan(previous, next) ? finished : [{ kind: "plan_changed", steps }, ...finished];
}

export function checkpointMilestone(checkpoint: Checkpoint): RunMilestoneDetail {
  return {
    kind: "checkpoint",
    checkpointId: checkpoint.id,
    stepIndex: checkpoint.stepIndex,
    status: checkpoint.status,
    summary: checkpoint.stateSnapshot.summary,
  };
}
