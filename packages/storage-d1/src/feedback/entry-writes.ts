import { and, eq, inArray, lt } from "drizzle-orm";
import {
  FEEDBACK_PURGE_RETENTION_MS,
  IdSchema,
  NotFoundError,
  buildFeedbackEntry,
  cloneFeedbackEntry,
  parseOrThrow,
  throwIfAborted,
  type FeedbackEntry,
  type OperationOptions,
} from "@bitig/core";
import { feedbackEntries, tasks } from "../schema";
import { requireFormRow } from "./form-queries";
import { resolveNowMs, resolveOrgId, throwCustomValidation } from "./helpers";
import { feedbackEntryToRecord } from "./mappers";
import type {
  CreateFeedbackEntryStoreInput,
  FeedbackDb,
  FeedbackStoreContext,
  PurgeFeedbackEntriesOptions,
} from "./types";

async function assertTaskInProject(
  db: FeedbackDb,
  taskId: string | null | undefined,
  projectId: string,
  signal: OperationOptions["signal"],
): Promise<void> {
  if (taskId === undefined || taskId === null) return;
  const validTaskId = parseOrThrow(IdSchema, taskId, "createFeedbackEntry taskId");
  const taskRow = await db
    .select({ id: tasks.id, projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, validTaskId))
    .get();
  throwIfAborted(signal);
  if (taskRow?.projectId !== projectId) {
    throw new NotFoundError("task", validTaskId);
  }
}

export async function createEntry(
  ctx: FeedbackStoreContext,
  input: CreateFeedbackEntryStoreInput,
  opts?: OperationOptions,
): Promise<FeedbackEntry> {
  const signal = opts?.signal;
  throwIfAborted(signal);
  const validFormId = parseOrThrow(IdSchema, input.formId, "createFeedbackEntry formId");
  const targetOrgId = resolveOrgId(ctx, input.orgId, "createFeedbackEntry orgId");
  if (input.orgId !== undefined && input.orgId !== ctx.orgId) {
    throw new NotFoundError("feedback_form", validFormId);
  }
  const formRow = await requireFormRow(ctx.db, validFormId, targetOrgId, signal);
  const projectId = input.projectId ?? formRow.projectId;
  if (projectId !== formRow.projectId) {
    throwCustomValidation(
      "createFeedbackEntry",
      "projectId",
      "entry projectId must match the form's projectId",
      projectId,
    );
  }
  await assertTaskInProject(ctx.db, input.taskId, formRow.projectId, signal);
  const entry = buildFeedbackEntry(
    { ...input, orgId: targetOrgId, projectId: formRow.projectId },
    ctx.deps,
  );
  await ctx.db.insert(feedbackEntries).values(feedbackEntryToRecord(entry));
  throwIfAborted(signal);
  return cloneFeedbackEntry(entry);
}

/**
 * Purges `rejected` and `spam` feedback entries older than `retentionMs`
 * (defaults to `FEEDBACK_PURGE_RETENTION_MS`, i.e. 30 days).
 * Returns the number of deleted rows.
 */
export async function purgeExpiredEntries(
  ctx: FeedbackStoreContext,
  options?: PurgeFeedbackEntriesOptions,
): Promise<number> {
  throwIfAborted(options?.signal);
  const nowMs = resolveNowMs(ctx.deps, options?.now);
  const cutoffMs = nowMs - (options?.retentionMs ?? FEEDBACK_PURGE_RETENTION_MS);
  const conditions = [
    inArray(feedbackEntries.outcome, ["rejected", "spam"]),
    lt(feedbackEntries.createdAt, cutoffMs),
  ];
  if (options?.allOrganisations === false) {
    conditions.push(eq(feedbackEntries.orgId, ctx.orgId));
  }
  const deleted = await ctx.db
    .delete(feedbackEntries)
    .where(and(...conditions))
    .returning({ id: feedbackEntries.id });
  throwIfAborted(options?.signal);
  return deleted.length;
}
