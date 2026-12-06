import { and, eq } from "drizzle-orm";
import {
  FeedbackPublicIdSchema,
  IdSchema,
  NotFoundError,
  cloneFeedbackForm,
  parseOrThrow,
  throwIfAborted,
  type FeedbackForm,
  type OperationOptions,
} from "@bitig/core";
import { feedbackForms, projects, type FeedbackFormRecord } from "../schema";
import { compareFeedbackForms, resolveOrgId, toFeedbackDb } from "./helpers";
import { recordToFeedbackForm } from "./mappers";
import type {
  FeedbackDb,
  FeedbackFormListFilter,
  FeedbackStoreContext,
  StringOrOptsArgs,
} from "./types";

/**
 * Resolves the owning organisation of a form by `publicId` (unscoped). Shared
 * by the standalone `findFormByPublicId` and `D1FeedbackStore`.
 */
export async function lookupFormOrgIdByPublicId(
  db: FeedbackDb,
  publicId: string,
  opts?: OperationOptions,
): Promise<string | null> {
  throwIfAborted(opts?.signal);
  const parsed = FeedbackPublicIdSchema.safeParse(publicId);
  if (!parsed.success) return null;
  const row = await db
    .select({ orgId: feedbackForms.orgId, projectOrgId: projects.orgId })
    .from(feedbackForms)
    .innerJoin(projects, eq(feedbackForms.projectId, projects.id))
    .where(eq(feedbackForms.publicId, parsed.data))
    .get();
  throwIfAborted(opts?.signal);
  if (!row) return null;
  return row.projectOrgId || row.orgId || null;
}

/**
 * Resolves the owning organisation ID for a feedback form by its `publicId`,
 * mirroring `findWebhookOrgId` for unauthenticated public submissions.
 */
export async function findFormByPublicId(
  dbInput: D1Database | FeedbackDb,
  publicId: string,
): Promise<string | null> {
  return lookupFormOrgIdByPublicId(toFeedbackDb(dbInput), publicId);
}

export const findFeedbackFormOrgId = findFormByPublicId;

/** Selects a form row by (already validated) ID within an organisation. */
export async function selectFormRow(
  db: FeedbackDb,
  id: string,
  orgId: string,
): Promise<FeedbackFormRecord | undefined> {
  return db
    .select()
    .from(feedbackForms)
    .where(and(eq(feedbackForms.id, id), eq(feedbackForms.orgId, orgId)))
    .get();
}

/** Like `selectFormRow`, but throws `NotFoundError` when the form is missing. */
export async function requireFormRow(
  db: FeedbackDb,
  id: string,
  orgId: string,
  signal: OperationOptions["signal"],
): Promise<FeedbackFormRecord> {
  const row = await selectFormRow(db, id, orgId);
  throwIfAborted(signal);
  if (!row) {
    throw new NotFoundError("feedback_form", id);
  }
  return row;
}

export async function getForm(
  ctx: FeedbackStoreContext,
  id: string,
  args: StringOrOptsArgs,
): Promise<FeedbackForm | null> {
  throwIfAborted(args.opts?.signal);
  const targetOrgId = resolveOrgId(ctx, args.value, "getFeedbackForm orgId");
  const validId = parseOrThrow(IdSchema, id, "getFeedbackForm");
  const row = await selectFormRow(ctx.db, validId, targetOrgId);
  throwIfAborted(args.opts?.signal);
  return row ? cloneFeedbackForm(recordToFeedbackForm(row)) : null;
}

export async function getFormByPublicId(
  ctx: FeedbackStoreContext,
  publicId: string,
  args: StringOrOptsArgs,
): Promise<FeedbackForm | null> {
  throwIfAborted(args.opts?.signal);
  const targetOrgId = resolveOrgId(ctx, args.value, "getFeedbackFormByPublicId orgId");
  const parsed = FeedbackPublicIdSchema.safeParse(publicId);
  if (!parsed.success) return null;
  const row = await ctx.db
    .select()
    .from(feedbackForms)
    .where(
      and(
        eq(feedbackForms.publicId, parsed.data),
        eq(feedbackForms.orgId, targetOrgId),
      ),
    )
    .get();
  throwIfAborted(args.opts?.signal);
  return row ? cloneFeedbackForm(recordToFeedbackForm(row)) : null;
}

async function selectFormRows(
  db: FeedbackDb,
  orgId: string,
  projectId: string | undefined,
): Promise<FeedbackFormRecord[]> {
  const where =
    projectId !== undefined
      ? and(eq(feedbackForms.orgId, orgId), eq(feedbackForms.projectId, projectId))
      : eq(feedbackForms.orgId, orgId);
  return db.select().from(feedbackForms).where(where).all();
}

export async function listForms(
  ctx: FeedbackStoreContext,
  filterOrProjectId: FeedbackFormListFilter | undefined,
  args: StringOrOptsArgs,
): Promise<FeedbackForm[]> {
  throwIfAborted(args.opts?.signal);
  const filterOrgId =
    typeof filterOrProjectId === "object" ? filterOrProjectId.orgId : undefined;
  const targetOrgId = resolveOrgId(
    ctx,
    args.value ?? filterOrgId,
    "listFeedbackForms orgId",
  );
  const projectId =
    typeof filterOrProjectId === "string"
      ? filterOrProjectId
      : filterOrProjectId?.projectId;
  const validProjectId =
    projectId !== undefined
      ? parseOrThrow(IdSchema, projectId, "listFeedbackForms projectId")
      : undefined;
  const rows = await selectFormRows(ctx.db, targetOrgId, validProjectId);
  throwIfAborted(args.opts?.signal);
  return rows
    .map(recordToFeedbackForm)
    .sort(compareFeedbackForms)
    .map(cloneFeedbackForm);
}
