/**
 * FeedbackForm entity and create/update input schemas (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import {
  IdSchema,
  LabelsSchema,
  TaskActorSchema,
  TaskPrioritySchema,
  TimestampSchema,
} from "../schemas";
import {
  DEFAULT_FEEDBACK_ENABLED,
  DEFAULT_FEEDBACK_THANK_YOU_TEXT,
  DEFAULT_FEEDBACK_TURNSTILE,
} from "./constants";
import {
  DEFAULT_FEEDBACK_FIELDS,
  FeedbackAccentColorSchema,
  FeedbackAllowedOriginsSchema,
  FeedbackBannedWordsSchema,
  FeedbackBlockedIpHashesSchema,
  FeedbackFieldsSchema,
  FeedbackFormIntroSchema,
  FeedbackFormNameSchema,
  FeedbackFormTitleSchema,
  FeedbackPublicIdSchema,
  FeedbackThankYouTextSchema,
} from "./field-schemas";

export const FeedbackFormSchema = z.strictObject({
  id: IdSchema,
  orgId: IdSchema,
  projectId: IdSchema,
  publicId: FeedbackPublicIdSchema,
  name: FeedbackFormNameSchema,
  title: FeedbackFormTitleSchema,
  intro: FeedbackFormIntroSchema,
  enabled: z.boolean(),
  fields: FeedbackFieldsSchema,
  allowedOrigins: FeedbackAllowedOriginsSchema,
  turnstile: z.boolean(),
  defaultLabels: LabelsSchema.exactOptional(),
  defaultPriority: TaskPrioritySchema.exactOptional(),
  thankYouText: FeedbackThankYouTextSchema,
  accentColor: FeedbackAccentColorSchema.exactOptional(),
  bannedWords: FeedbackBannedWordsSchema.exactOptional(),
  blockedIpHashes: FeedbackBlockedIpHashesSchema.exactOptional(),
  submissionCount: z.number().int().nonnegative(),
  lastSubmittedAt: TimestampSchema.exactOptional(),
  createdBy: TaskActorSchema.exactOptional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export const CreateFeedbackFormInputSchema = z.strictObject({
  id: IdSchema.optional(),
  orgId: IdSchema.optional(),
  projectId: IdSchema,
  publicId: FeedbackPublicIdSchema.optional(),
  name: FeedbackFormNameSchema,
  title: FeedbackFormTitleSchema.optional(),
  intro: FeedbackFormIntroSchema.default(""),
  enabled: z.boolean().default(DEFAULT_FEEDBACK_ENABLED),
  fields: FeedbackFieldsSchema.default(DEFAULT_FEEDBACK_FIELDS),
  allowedOrigins: FeedbackAllowedOriginsSchema.default([]),
  turnstile: z.boolean().default(DEFAULT_FEEDBACK_TURNSTILE),
  defaultLabels: LabelsSchema.optional(),
  defaultPriority: TaskPrioritySchema.optional(),
  thankYouText: FeedbackThankYouTextSchema.default(DEFAULT_FEEDBACK_THANK_YOU_TEXT),
  accentColor: FeedbackAccentColorSchema.optional(),
  bannedWords: FeedbackBannedWordsSchema.optional(),
  blockedIpHashes: FeedbackBlockedIpHashesSchema.optional(),
  createdBy: TaskActorSchema.optional(),
});

export const UpdateFeedbackFormInputSchema = z
  .strictObject({
    name: FeedbackFormNameSchema.optional(),
    title: FeedbackFormTitleSchema.optional(),
    intro: FeedbackFormIntroSchema.optional(),
    enabled: z.boolean().optional(),
    fields: FeedbackFieldsSchema.optional(),
    allowedOrigins: FeedbackAllowedOriginsSchema.optional(),
    turnstile: z.boolean().optional(),
    defaultLabels: LabelsSchema.nullable().optional(),
    defaultPriority: TaskPrioritySchema.nullable().optional(),
    thankYouText: FeedbackThankYouTextSchema.optional(),
    accentColor: FeedbackAccentColorSchema.nullable().optional(),
    bannedWords: FeedbackBannedWordsSchema.nullable().optional(),
    blockedIpHashes: FeedbackBlockedIpHashesSchema.nullable().optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Patch must contain at least one field",
  });
