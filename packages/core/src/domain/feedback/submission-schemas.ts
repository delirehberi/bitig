/**
 * Visitor submission, FeedbackEntry and triage input schemas (#BIT-174, #BIT-179).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import { RESOURCE_URL_MAX } from "../constants";
import { IdSchema, TaskActorSchema, TimestampSchema } from "../schemas";
import {
  DEFAULT_FEEDBACK_ENTRY_OUTCOME,
  FEEDBACK_CATEGORY_MAX,
  FEEDBACK_HASH_MAX,
  FEEDBACK_SUBMISSION_BODY_MAX,
  FEEDBACK_SUBMISSION_TITLE_MAX,
  FEEDBACK_SUBMITTER_EMAIL_MAX,
  FEEDBACK_SUBMITTER_NAME_MAX,
  FEEDBACK_USER_AGENT_MAX,
} from "./constants";
import {
  FeedbackCategoryOptionSchema,
  FeedbackEntryOutcomeSchema,
  PlainMultiLineSchema,
  PlainSingleLineSchema,
} from "./field-schemas";
import { sanitizeSingleLinePlainText } from "./text";

// ---------------------------------------------------------------------------
// Feedback Submission Input Schema
// ---------------------------------------------------------------------------

export const FeedbackSubmissionTitleSchema = PlainSingleLineSchema(
  FEEDBACK_SUBMISSION_TITLE_MAX,
  "Title",
);

export const FeedbackSubmissionBodySchema = PlainMultiLineSchema(
  FEEDBACK_SUBMISSION_BODY_MAX,
  "Details",
);

export const FeedbackSubmitterEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(FEEDBACK_SUBMITTER_EMAIL_MAX)
  .pipe(z.email());

export const FeedbackSubmitterNameSchema = PlainSingleLineSchema(
  FEEDBACK_SUBMITTER_NAME_MAX,
  "Name",
);

export const FeedbackPageUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(RESOURCE_URL_MAX);

/**
 * Validates raw visitor submission input. Enforces plain-text limits:
 * title max 200 chars, body max 5,000 chars. Blank optional fields (`""`) are
 * normalized to `undefined` so HTML form posts and JSON bodies behave identically.
 */
export const FeedbackSubmissionInputSchema = z
  .strictObject({
    title: FeedbackSubmissionTitleSchema,
    body: FeedbackSubmissionBodySchema,
    category: z
      .string()
      .transform(sanitizeSingleLinePlainText)
      .pipe(z.string().max(FEEDBACK_CATEGORY_MAX))
      .optional()
      .transform((val) => (val !== undefined && val.length > 0 ? val : undefined)),
    submitterEmail: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val !== undefined && val.length > 0 ? val : undefined))
      .pipe(FeedbackSubmitterEmailSchema.optional()),
    submitterName: z
      .string()
      .transform(sanitizeSingleLinePlainText)
      .pipe(z.string().max(FEEDBACK_SUBMITTER_NAME_MAX))
      .optional()
      .transform((val) => (val !== undefined && val.length > 0 ? val : undefined)),
    pageUrl: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val !== undefined && val.length > 0 ? val : undefined))
      .pipe(FeedbackPageUrlSchema.optional()),
  });

// ---------------------------------------------------------------------------
// FeedbackEntry Entity & Input Schemas
// ---------------------------------------------------------------------------

export const FeedbackEntrySchema = z.strictObject({
  id: IdSchema,
  taskId: IdSchema.nullable(),
  formId: IdSchema,
  orgId: IdSchema,
  projectId: IdSchema,
  outcome: FeedbackEntryOutcomeSchema,
  category: FeedbackCategoryOptionSchema.exactOptional(),
  submitterEmail: FeedbackSubmitterEmailSchema.exactOptional(),
  submitterName: FeedbackSubmitterNameSchema.exactOptional(),
  pageUrl: FeedbackPageUrlSchema.exactOptional(),
  ipHash: z.string().trim().min(1).max(FEEDBACK_HASH_MAX).exactOptional(),
  bodyHash: z.string().trim().min(1).max(FEEDBACK_HASH_MAX).exactOptional(),
  userAgent: z.string().trim().min(1).max(FEEDBACK_USER_AGENT_MAX).exactOptional(),
  spamScore: z.number().int().nonnegative(),
  reviewedBy: TaskActorSchema.exactOptional(),
  reviewedAt: TimestampSchema.exactOptional(),
  createdAt: TimestampSchema,
});

export const CreateFeedbackEntryInputSchema = z.strictObject({
  id: IdSchema.optional(),
  taskId: IdSchema.nullable().default(null),
  formId: IdSchema,
  orgId: IdSchema,
  projectId: IdSchema,
  outcome: FeedbackEntryOutcomeSchema.default(DEFAULT_FEEDBACK_ENTRY_OUTCOME),
  category: FeedbackCategoryOptionSchema.optional(),
  submitterEmail: FeedbackSubmitterEmailSchema.optional(),
  submitterName: FeedbackSubmitterNameSchema.optional(),
  pageUrl: FeedbackPageUrlSchema.optional(),
  ipHash: z.string().trim().min(1).max(FEEDBACK_HASH_MAX).optional(),
  bodyHash: z.string().trim().min(1).max(FEEDBACK_HASH_MAX).optional(),
  userAgent: z
    .string()
    .trim()
    .transform((ua) => ua.slice(0, FEEDBACK_USER_AGENT_MAX))
    .pipe(z.string().max(FEEDBACK_USER_AGENT_MAX))
    .optional()
    .transform((ua) => (ua !== undefined && ua.length > 0 ? ua : undefined)),
  spamScore: z.number().int().nonnegative().default(0),
  reviewedBy: TaskActorSchema.optional(),
  reviewedAt: TimestampSchema.optional(),
});

// ---------------------------------------------------------------------------
// Task Feedback Triage (#BIT-179)
// ---------------------------------------------------------------------------

export const MergeTaskFeedbackInputSchema = z.strictObject({
  taskId: IdSchema,
});
