import { and, eq } from "drizzle-orm";
import {
  FeedbackEntryOutcomeSchema,
  IdSchema,
  NotFoundError,
  TaskActorSchema,
  cloneFeedbackEntry,
  parseOrThrow,
  throwIfAborted,
  toTimestamp,
  type FeedbackEntry,
  type FeedbackEntryOutcome,
  type RuntimeDeps,
} from "@bitig/core";
import { feedbackEntries, type FeedbackEntryRecord } from "../schema";
import { selectEntryRowById, selectEntryRowByTaskId } from "./entry-queries";
import { recordToFeedbackEntry } from "./mappers";
import type { FeedbackStoreContext, SetFeedbackEntryOutcomeOptions } from "./types";

function parseReviewer(
  existingRow: FeedbackEntryRecord,
  options: SetFeedbackEntryOutcomeOptions | undefined,
): string | null {
  const rawReviewer =
    options?.reviewedBy !== undefined ? options.reviewedBy : options?.actor;
  if (rawReviewer === undefined) return existingRow.reviewedBy;
  if (rawReviewer === null) return null;
  return parseOrThrow(TaskActorSchema, rawReviewer, "setFeedbackEntryOutcome reviewedBy");
}

function resolveReviewedBy(
  existingRow: FeedbackEntryRecord,
  outcome: FeedbackEntryOutcome,
  options: SetFeedbackEntryOutcomeOptions | undefined,
): string | null {
  // Always validate first: an invalid reviewer/actor throws even for `pending`.
  const reviewedBy = parseReviewer(existingRow, options);
  return outcome === "pending" && options?.reviewedBy === undefined ? null : reviewedBy;
}

function reviewedAtToMs(reviewedAt: Date | string | number): number {
  if (typeof reviewedAt === "number") return reviewedAt;
  if (reviewedAt instanceof Date) return reviewedAt.getTime();
  return Date.parse(toTimestamp(new Date(reviewedAt)));
}

function resolveReviewedAtMs(
  deps: RuntimeDeps,
  outcome: FeedbackEntryOutcome,
  options: SetFeedbackEntryOutcomeOptions | undefined,
): number | null {
  if (options?.reviewedAt !== undefined) return reviewedAtToMs(options.reviewedAt);
  if (outcome === "pending") return null;
  return deps.clock().getTime();
}

async function applyEntryOutcomeUpdate(
  ctx: FeedbackStoreContext,
  existingRow: FeedbackEntryRecord,
  outcome: FeedbackEntryOutcome,
  options?: SetFeedbackEntryOutcomeOptions,
): Promise<FeedbackEntry> {
  const reviewedBy = resolveReviewedBy(existingRow, outcome, options);
  const reviewedAt = resolveReviewedAtMs(ctx.deps, outcome, options);
  const taskId = options?.clearTaskId === true ? null : existingRow.taskId;
  await ctx.db
    .update(feedbackEntries)
    .set({ outcome, reviewedBy, reviewedAt, taskId })
    .where(
      and(eq(feedbackEntries.id, existingRow.id), eq(feedbackEntries.orgId, ctx.orgId)),
    );
  throwIfAborted(options?.signal);
  const updatedRecord: FeedbackEntryRecord = {
    ...existingRow,
    outcome,
    reviewedBy,
    reviewedAt,
    taskId,
  };
  return cloneFeedbackEntry(recordToFeedbackEntry(updatedRecord));
}

export async function setEntryOutcome(
  ctx: FeedbackStoreContext,
  id: string,
  outcome: FeedbackEntryOutcome,
  options?: SetFeedbackEntryOutcomeOptions,
): Promise<FeedbackEntry> {
  throwIfAborted(options?.signal);
  const validId = parseOrThrow(IdSchema, id, "setFeedbackEntryOutcome");
  const validOutcome = parseOrThrow(
    FeedbackEntryOutcomeSchema,
    outcome,
    "setFeedbackEntryOutcome outcome",
  );
  const existingRow = await selectEntryRowById(ctx.db, validId, ctx.orgId);
  throwIfAborted(options?.signal);
  if (!existingRow) {
    throw new NotFoundError("feedback_entry", validId);
  }
  return applyEntryOutcomeUpdate(ctx, existingRow, validOutcome, options);
}

export async function setEntryOutcomeByTaskId(
  ctx: FeedbackStoreContext,
  taskId: string,
  outcome: FeedbackEntryOutcome,
  options?: SetFeedbackEntryOutcomeOptions,
): Promise<FeedbackEntry> {
  throwIfAborted(options?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "setFeedbackEntryOutcomeByTaskId");
  const validOutcome = parseOrThrow(
    FeedbackEntryOutcomeSchema,
    outcome,
    "setFeedbackEntryOutcomeByTaskId outcome",
  );
  const existingRow = await selectEntryRowByTaskId(ctx.db, validTaskId, ctx.orgId);
  throwIfAborted(options?.signal);
  if (!existingRow) {
    throw new NotFoundError("feedback_entry", validTaskId);
  }
  return applyEntryOutcomeUpdate(ctx, existingRow, validOutcome, options);
}
