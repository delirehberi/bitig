import { and, eq, sql } from "drizzle-orm";
import {
  FeedbackFormSchema,
  FeedbackPublicIdSchema,
  IdSchema,
  NotFoundError,
  applyFeedbackFormPatch,
  buildFeedbackForm,
  cloneFeedbackForm,
  parseOrThrow,
  throwIfAborted,
  toTimestamp,
  type CreateFeedbackFormInput,
  type FeedbackForm,
  type OperationOptions,
  type UpdateFeedbackFormInput,
} from "@bitig/core";
import { feedbackEntries, feedbackForms, projects } from "../schema";
import {
  PUBLIC_ID_COLLISION_MAX_RETRIES,
  generateDistinctPublicId,
  isPublicIdConflict,
  resolveOrgId,
  throwCustomValidation,
} from "./helpers";
import { feedbackFormToRecord, recordToFeedbackForm } from "./mappers";
import { requireFormRow } from "./form-queries";
import type { FeedbackDb, FeedbackStoreContext, StringOrOptsArgs } from "./types";

function formScope(id: string, orgId: string) {
  return and(eq(feedbackForms.id, id), eq(feedbackForms.orgId, orgId));
}

async function assertProjectInOrg(
  db: FeedbackDb,
  projectId: string,
  orgId: string,
  signal: OperationOptions["signal"],
): Promise<void> {
  const validProjectId = parseOrThrow(IdSchema, projectId, "createFeedbackForm projectId");
  const projectRow = await db
    .select({ id: projects.id, orgId: projects.orgId })
    .from(projects)
    .where(and(eq(projects.id, validProjectId), eq(projects.orgId, orgId)))
    .get();
  throwIfAborted(signal);
  if (!projectRow) {
    throw new NotFoundError("project", validProjectId);
  }
}

function buildNewForm(
  ctx: FeedbackStoreContext,
  input: CreateFeedbackFormInput,
  targetOrgId: string,
  opts: OperationOptions | undefined,
): FeedbackForm {
  return buildFeedbackForm(
    {
      ...input,
      orgId: targetOrgId,
      ...(input.publicId !== undefined
        ? {}
        : { publicId: generateDistinctPublicId(ctx.deps) }),
      ...(opts?.actor !== undefined && input.createdBy === undefined
        ? { createdBy: opts.actor }
        : {}),
    },
    targetOrgId,
    ctx.deps,
  );
}

interface InsertRetryOptions {
  readonly explicitPublicId: boolean;
  readonly signal: OperationOptions["signal"];
}

async function insertFormWithRetry(
  ctx: FeedbackStoreContext,
  initial: FeedbackForm,
  retry: InsertRetryOptions,
): Promise<FeedbackForm> {
  let form = initial;
  for (let attempt = 0; ; attempt++) {
    try {
      await ctx.db.insert(feedbackForms).values(feedbackFormToRecord(form));
      throwIfAborted(retry.signal);
      return cloneFeedbackForm(form);
    } catch (err) {
      if (!isPublicIdConflict(err)) throw err;
      if (retry.explicitPublicId || attempt >= PUBLIC_ID_COLLISION_MAX_RETRIES) {
        throwCustomValidation(
          "createFeedbackForm",
          "publicId",
          "publicId is already in use",
          form.publicId,
        );
      }
      form = {
        ...form,
        publicId: generateDistinctPublicId(ctx.deps, form.publicId, attempt + 1),
      };
    }
  }
}

export async function createForm(
  ctx: FeedbackStoreContext,
  input: CreateFeedbackFormInput,
  args: StringOrOptsArgs,
): Promise<FeedbackForm> {
  const { opts } = args;
  throwIfAborted(opts?.signal);
  const targetOrgId = resolveOrgId(ctx, args.value ?? input.orgId, "createFeedbackForm orgId");
  if (input.orgId !== undefined && input.orgId !== targetOrgId) {
    throwCustomValidation(
      "createFeedbackForm",
      "orgId",
      "input.orgId does not match target organisation",
      input.orgId,
    );
  }
  await assertProjectInOrg(ctx.db, input.projectId, targetOrgId, opts?.signal);
  const form = buildNewForm(ctx, input, targetOrgId, opts);
  return insertFormWithRetry(ctx, form, {
    explicitPublicId: input.publicId !== undefined,
    signal: opts?.signal,
  });
}

export async function updateForm(
  ctx: FeedbackStoreContext,
  id: string,
  patch: UpdateFeedbackFormInput,
  args: StringOrOptsArgs,
): Promise<FeedbackForm> {
  const signal = args.opts?.signal;
  throwIfAborted(signal);
  const targetOrgId = resolveOrgId(ctx, args.value, "updateFeedbackForm orgId");
  const validId = parseOrThrow(IdSchema, id, "updateFeedbackForm");
  const existingRow = await requireFormRow(ctx.db, validId, targetOrgId, signal);
  const existing = recordToFeedbackForm(existingRow);
  const next = applyFeedbackFormPatch(existing, patch, ctx.deps.clock());
  await ctx.db
    .update(feedbackForms)
    .set(feedbackFormToRecord(next))
    .where(formScope(validId, targetOrgId));
  throwIfAborted(signal);
  return cloneFeedbackForm(next);
}

export async function deleteForm(
  ctx: FeedbackStoreContext,
  id: string,
  args: StringOrOptsArgs,
): Promise<void> {
  const signal = args.opts?.signal;
  throwIfAborted(signal);
  const targetOrgId = resolveOrgId(ctx, args.value, "deleteFeedbackForm orgId");
  const validId = parseOrThrow(IdSchema, id, "deleteFeedbackForm");
  const existingRow = await ctx.db
    .select({ id: feedbackForms.id })
    .from(feedbackForms)
    .where(formScope(validId, targetOrgId))
    .get();
  throwIfAborted(signal);
  if (!existingRow) {
    throw new NotFoundError("feedback_form", validId);
  }
  await ctx.db
    .delete(feedbackEntries)
    .where(
      and(eq(feedbackEntries.formId, validId), eq(feedbackEntries.orgId, targetOrgId)),
    );
  await ctx.db.delete(feedbackForms).where(formScope(validId, targetOrgId));
  throwIfAborted(signal);
}

interface RotationCandidateOptions {
  readonly explicitPublicId: string | undefined;
  readonly attempt: number;
  readonly updatedAt: string;
}

function buildRotationCandidate(
  ctx: FeedbackStoreContext,
  existing: FeedbackForm,
  options: RotationCandidateOptions,
): { readonly publicId: string; readonly form: FeedbackForm } {
  const publicId =
    options.explicitPublicId !== undefined
      ? parseOrThrow(
          FeedbackPublicIdSchema,
          options.explicitPublicId,
          "rotateFeedbackFormPublicId publicId",
        )
      : generateDistinctPublicId(ctx.deps, existing.publicId, options.attempt);
  const form: FeedbackForm = parseOrThrow(
    FeedbackFormSchema,
    { ...existing, publicId, updatedAt: options.updatedAt },
    "rotateFeedbackFormPublicId result",
  );
  return { publicId, form };
}

function nonDecreasingTimestamp(ctx: FeedbackStoreContext, previous: string): string {
  const candidateTime = toTimestamp(ctx.deps.clock());
  return Date.parse(candidateTime) >= Date.parse(previous) ? candidateTime : previous;
}

export async function rotatePublicId(
  ctx: FeedbackStoreContext,
  id: string,
  args: StringOrOptsArgs,
): Promise<FeedbackForm> {
  const explicitPublicId = args.value;
  const signal = args.opts?.signal;
  throwIfAborted(signal);
  const validId = parseOrThrow(IdSchema, id, "rotateFeedbackFormPublicId");
  const existing = recordToFeedbackForm(
    await requireFormRow(ctx.db, validId, ctx.orgId, signal),
  );
  const updatedAt = nonDecreasingTimestamp(ctx, existing.updatedAt);
  for (let attempt = 0; ; attempt++) {
    const candidate = buildRotationCandidate(ctx, existing, {
      explicitPublicId,
      attempt,
      updatedAt,
    });
    try {
      await ctx.db
        .update(feedbackForms)
        .set({
          publicId: candidate.form.publicId,
          updatedAt: Date.parse(candidate.form.updatedAt),
        })
        .where(formScope(validId, ctx.orgId));
      throwIfAborted(signal);
      return cloneFeedbackForm(candidate.form);
    } catch (err) {
      if (!isPublicIdConflict(err)) throw err;
      if (explicitPublicId !== undefined || attempt >= PUBLIC_ID_COLLISION_MAX_RETRIES) {
        throwCustomValidation(
          "rotateFeedbackFormPublicId",
          "publicId",
          "publicId is already in use",
          candidate.publicId,
        );
      }
    }
  }
}

export async function recordFormSubmission(
  ctx: FeedbackStoreContext,
  id: string,
  opts?: OperationOptions,
): Promise<FeedbackForm> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "recordFeedbackSubmission");
  const existingRow = await requireFormRow(ctx.db, validId, ctx.orgId, opts?.signal);
  const nowMs = ctx.deps.clock().getTime();
  const updatedRows = await ctx.db
    .update(feedbackForms)
    .set({
      submissionCount: sql`${feedbackForms.submissionCount} + 1`,
      lastSubmittedAt: nowMs,
      updatedAt: Math.max(nowMs, existingRow.updatedAt),
    })
    .where(formScope(validId, ctx.orgId))
    .returning();
  throwIfAborted(opts?.signal);
  const updated = updatedRows[0];
  if (!updated) {
    throw new NotFoundError("feedback_form", validId);
  }
  return cloneFeedbackForm(recordToFeedbackForm(updated));
}
