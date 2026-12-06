/**
 * Feedback domain types (#BIT-174, #BIT-179). Type-only module.
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import type { z } from "zod";
import type { CreateTaskInput } from "../types";
import type {
  FEEDBACK_EMAIL_MODES,
  FEEDBACK_ENTRY_OUTCOMES,
  FEEDBACK_NAME_MODES,
} from "./constants";
import type { FeedbackFieldsSchema } from "./field-schemas";
import type {
  CreateFeedbackFormInputSchema,
  FeedbackFormSchema,
  UpdateFeedbackFormInputSchema,
} from "./form-schemas";
import type {
  CreateFeedbackEntryInputSchema,
  FeedbackEntrySchema,
  FeedbackSubmissionInputSchema,
  MergeTaskFeedbackInputSchema,
} from "./submission-schemas";

// ---------------------------------------------------------------------------
// Modes & outcomes
// ---------------------------------------------------------------------------

export type FeedbackEmailMode = (typeof FEEDBACK_EMAIL_MODES)[number];
export type FeedbackNameMode = (typeof FEEDBACK_NAME_MODES)[number];
export type FeedbackEntryOutcome = (typeof FEEDBACK_ENTRY_OUTCOMES)[number];

// ---------------------------------------------------------------------------
// Schema-derived types
// ---------------------------------------------------------------------------

export type FeedbackFields = z.output<typeof FeedbackFieldsSchema>;
export type FeedbackFieldsInput = z.input<typeof FeedbackFieldsSchema>;

export type FeedbackForm = z.output<typeof FeedbackFormSchema>;
export type CreateFeedbackFormInput = z.input<typeof CreateFeedbackFormInputSchema>;
export type ParsedCreateFeedbackFormInput = z.output<typeof CreateFeedbackFormInputSchema>;
export type UpdateFeedbackFormInput = z.input<typeof UpdateFeedbackFormInputSchema>;
export type ParsedUpdateFeedbackFormInput = z.output<typeof UpdateFeedbackFormInputSchema>;

export type FeedbackSubmissionInput = z.input<typeof FeedbackSubmissionInputSchema>;
export type FeedbackSubmission = z.output<typeof FeedbackSubmissionInputSchema>;

export type FeedbackEntry = z.output<typeof FeedbackEntrySchema>;
export type CreateFeedbackEntryInput = z.input<typeof CreateFeedbackEntryInputSchema>;
export type ParsedCreateFeedbackEntryInput = z.output<typeof CreateFeedbackEntryInputSchema>;

export type MergeTaskFeedbackInput = z.input<typeof MergeTaskFeedbackInputSchema>;

// ---------------------------------------------------------------------------
// Spam scoring
// ---------------------------------------------------------------------------

export interface SpamScoreSubmissionInput {
  readonly title: string;
  readonly body: string;
  readonly submitterName?: string | undefined;
}

export interface SpamScoreFormConfig {
  readonly bannedWords?: readonly string[] | undefined;
  readonly fields?:
    | {
        readonly bannedWords?: readonly string[] | undefined;
      }
    | undefined;
}

export interface SpamScoreBreakdown {
  readonly score: number;
  readonly isSpam: boolean;
  readonly linkCount: number;
  readonly repeatedText: boolean;
  readonly matchedBannedWords: string[];
}

// ---------------------------------------------------------------------------
// Task creation & IP blocking
// ---------------------------------------------------------------------------

export type FeedbackFormTaskConfig = Pick<
  FeedbackForm,
  "projectId" | "name"
> & {
  readonly defaultLabels?: readonly string[] | undefined;
  readonly defaultPriority?: CreateTaskInput["priority"] | undefined;
  readonly fields?: FeedbackForm["fields"] | undefined;
};

export interface FeedbackBlockedIpConfig {
  readonly blockedIpHashes?: readonly string[] | undefined;
  readonly fields?:
    | {
        readonly blockedIpHashes?: readonly string[] | undefined;
      }
    | undefined;
}
