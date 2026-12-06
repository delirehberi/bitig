import { and, count, eq, gte, inArray, type SQL } from "drizzle-orm";
import {
  FEEDBACK_DUPLICATE_WINDOW_MS,
  FeedbackEntryOutcomeSchema,
  IdSchema,
  cloneFeedbackEntry,
  parseOrThrow,
  throwIfAborted,
  type FeedbackEntry,
  type OperationOptions,
} from "@bitig/core";
import { feedbackEntries, type FeedbackEntryRecord } from "../schema";
import { compareFeedbackEntries, resolveNowMs } from "./helpers";
import { recordToFeedbackEntry } from "./mappers";
import type {
  FeedbackDb,
  FeedbackDuplicateEntryInput,
  FeedbackEntryListFilter,
  FeedbackStoreContext,
} from "./types";

function toEntryOrNull(row: FeedbackEntryRecord | undefined): FeedbackEntry | null {
  return row ? cloneFeedbackEntry(recordToFeedbackEntry(row)) : null;
}

/** Selects an entry row by (already validated) ID within an organisation. */
export async function selectEntryRowById(
  db: FeedbackDb,
  id: string,
  orgId: string,
): Promise<FeedbackEntryRecord | undefined> {
  return db
    .select()
    .from(feedbackEntries)
    .where(and(eq(feedbackEntries.id, id), eq(feedbackEntries.orgId, orgId)))
    .get();
}

/** Selects an entry row by (already validated) task ID within an organisation. */
export async function selectEntryRowByTaskId(
  db: FeedbackDb,
  taskId: string,
  orgId: string,
): Promise<FeedbackEntryRecord | undefined> {
  return db
    .select()
    .from(feedbackEntries)
    .where(and(eq(feedbackEntries.taskId, taskId), eq(feedbackEntries.orgId, orgId)))
    .get();
}

export async function getEntry(
  ctx: FeedbackStoreContext,
  id: string,
  opts?: OperationOptions,
): Promise<FeedbackEntry | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getFeedbackEntry");
  const row = await selectEntryRowById(ctx.db, validId, ctx.orgId);
  throwIfAborted(opts?.signal);
  return toEntryOrNull(row);
}

export async function getEntryByTaskId(
  ctx: FeedbackStoreContext,
  taskId: string,
  opts?: OperationOptions,
): Promise<FeedbackEntry | null> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getFeedbackEntryByTaskId");
  const row = await selectEntryRowByTaskId(ctx.db, validTaskId, ctx.orgId);
  throwIfAborted(opts?.signal);
  return toEntryOrNull(row);
}

function entryFilterConditions(
  orgId: string,
  filter: FeedbackEntryListFilter | undefined,
): SQL[] {
  const conditions = [eq(feedbackEntries.orgId, orgId)];
  if (filter?.formId !== undefined) {
    const validFormId = parseOrThrow(IdSchema, filter.formId, "listFeedbackEntries formId");
    conditions.push(eq(feedbackEntries.formId, validFormId));
  }
  if (filter?.projectId !== undefined) {
    const validProjectId = parseOrThrow(
      IdSchema,
      filter.projectId,
      "listFeedbackEntries projectId",
    );
    conditions.push(eq(feedbackEntries.projectId, validProjectId));
  }
  if (filter?.outcome !== undefined) {
    const validOutcome = parseOrThrow(
      FeedbackEntryOutcomeSchema,
      filter.outcome,
      "listFeedbackEntries outcome",
    );
    conditions.push(eq(feedbackEntries.outcome, validOutcome));
  }
  return conditions;
}

export async function listEntries(
  ctx: FeedbackStoreContext,
  filter?: FeedbackEntryListFilter,
  opts?: OperationOptions,
): Promise<FeedbackEntry[]> {
  throwIfAborted(opts?.signal);
  const conditions = entryFilterConditions(ctx.orgId, filter);
  const rows = await ctx.db
    .select()
    .from(feedbackEntries)
    .where(and(...conditions))
    .all();
  throwIfAborted(opts?.signal);
  return rows
    .map(recordToFeedbackEntry)
    .sort(compareFeedbackEntries)
    .map(cloneFeedbackEntry);
}

export async function getPendingCount(
  ctx: FeedbackStoreContext,
  formId: string,
  opts?: OperationOptions,
): Promise<number> {
  throwIfAborted(opts?.signal);
  const validFormId = parseOrThrow(IdSchema, formId, "getFeedbackPendingCount");
  const row = await ctx.db
    .select({ total: count() })
    .from(feedbackEntries)
    .where(
      and(
        eq(feedbackEntries.formId, validFormId),
        eq(feedbackEntries.orgId, ctx.orgId),
        eq(feedbackEntries.outcome, "pending"),
      ),
    )
    .get();
  throwIfAborted(opts?.signal);
  return row?.total ?? 0;
}

function buildPendingCounts(
  validFormIds: readonly string[] | undefined,
  rows: readonly { formId: string; total: number }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const formId of validFormIds ?? []) {
    counts.set(formId, 0);
  }
  for (const row of rows) {
    counts.set(row.formId, row.total);
  }
  return counts;
}

export async function getPendingCountsByFormIds(
  ctx: FeedbackStoreContext,
  formIds?: readonly string[],
  opts?: OperationOptions,
): Promise<Map<string, number>> {
  throwIfAborted(opts?.signal);
  if (formIds?.length === 0) {
    return new Map();
  }
  const validFormIds = formIds?.map((id) =>
    parseOrThrow(IdSchema, id, "getPendingCountsByFormIds"),
  );
  const conditions = [
    eq(feedbackEntries.orgId, ctx.orgId),
    eq(feedbackEntries.outcome, "pending"),
  ];
  if (validFormIds !== undefined) {
    conditions.push(inArray(feedbackEntries.formId, validFormIds));
  }
  const rows = await ctx.db
    .select({ formId: feedbackEntries.formId, total: count() })
    .from(feedbackEntries)
    .where(and(...conditions))
    .groupBy(feedbackEntries.formId)
    .all();
  throwIfAborted(opts?.signal);
  return buildPendingCounts(validFormIds, rows);
}

export async function findDuplicateEntry(
  ctx: FeedbackStoreContext,
  input: FeedbackDuplicateEntryInput,
  opts?: OperationOptions,
): Promise<FeedbackEntry | null> {
  throwIfAborted(opts?.signal);
  const ipHash = input.ipHash.trim();
  const bodyHash = input.bodyHash.trim();
  if (ipHash.length === 0 || bodyHash.length === 0) {
    return null;
  }
  const nowMs = resolveNowMs(ctx.deps, input.now);
  const cutoffMs = nowMs - (input.windowMs ?? FEEDBACK_DUPLICATE_WINDOW_MS);
  const conditions = [
    eq(feedbackEntries.orgId, ctx.orgId),
    eq(feedbackEntries.ipHash, ipHash),
    eq(feedbackEntries.bodyHash, bodyHash),
    gte(feedbackEntries.createdAt, cutoffMs),
  ];
  if (input.formId !== undefined) {
    const validFormId = parseOrThrow(
      IdSchema,
      input.formId,
      "findDuplicateFeedbackEntry formId",
    );
    conditions.push(eq(feedbackEntries.formId, validFormId));
  }
  const row = await ctx.db
    .select()
    .from(feedbackEntries)
    .where(and(...conditions))
    .get();
  throwIfAborted(opts?.signal);
  return toEntryOrNull(row);
}
