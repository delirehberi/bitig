/**
 * Project feedback forms: domain types, Zod schemas, spam scoring heuristics,
 * and task-from-submission mapping (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 *
 * Public entry point of the feedback module; re-exports the same API the former
 * single-file `domain/feedback.ts` exposed.
 */
export {
  FEEDBACK_LABEL,
  FEEDBACK_EMAIL_MODES,
  FEEDBACK_ENTRY_OUTCOMES,
  DEFAULT_FEEDBACK_ENTRY_OUTCOME,
  FEEDBACK_FORM_NAME_MAX,
  FEEDBACK_FORM_TITLE_MAX,
  FEEDBACK_FORM_INTRO_MAX,
  FEEDBACK_THANK_YOU_TEXT_MAX,
  DEFAULT_FEEDBACK_THANK_YOU_TEXT,
  DEFAULT_FEEDBACK_ENABLED,
  DEFAULT_FEEDBACK_TURNSTILE,
  FEEDBACK_PUBLIC_ID_PATTERN,
  FEEDBACK_CATEGORIES_MAX_COUNT,
  FEEDBACK_SUBMISSION_TITLE_MAX,
  FEEDBACK_SUBMISSION_BODY_MAX,
  FEEDBACK_SUBMITTER_NAME_MAX,
  FEEDBACK_SUBMITTER_EMAIL_MAX,
  FEEDBACK_PENDING_CAP,
  FEEDBACK_MIN_FILL_MS,
  FEEDBACK_MAX_FILL_MS,
  FEEDBACK_DUPLICATE_WINDOW_MS,
  FEEDBACK_PURGE_RETENTION_MS,
  FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD,
} from "./constants";
export { normalizeAllowedOrigin } from "./text";
export {
  FeedbackEntryOutcomeSchema,
  FeedbackBlockedIpHashSchema,
  FeedbackFieldsSchema,
  DEFAULT_FEEDBACK_FIELDS,
  FeedbackPublicIdSchema,
} from "./field-schemas";
export {
  FeedbackFormSchema,
  CreateFeedbackFormInputSchema,
  UpdateFeedbackFormInputSchema,
} from "./form-schemas";
export {
  FeedbackPageUrlSchema,
  FeedbackSubmissionInputSchema,
  FeedbackEntrySchema,
  CreateFeedbackEntryInputSchema,
  MergeTaskFeedbackInputSchema,
} from "./submission-schemas";
export type {
  FeedbackEmailMode,
  FeedbackEntryOutcome,
  FeedbackFields,
  FeedbackForm,
  CreateFeedbackFormInput,
  UpdateFeedbackFormInput,
  FeedbackSubmission,
  FeedbackEntry,
  CreateFeedbackEntryInput,
} from "./types";
export {
  countFeedbackLinks,
  evaluateFeedbackSpam,
  spamScore,
  isHighSpamScore,
} from "./spam";
export {
  validateFeedbackSubmissionForForm,
  feedbackTaskActor,
  taskFromFeedbackSubmission,
} from "./submission";
export {
  generateFeedbackPublicId,
  isFeedbackIpHashBlocked,
  cloneFeedbackForm,
  buildFeedbackForm,
} from "./form";
export {
  applyFeedbackFormPatch,
} from "./form-patch";
export {
  cloneFeedbackEntry,
  buildFeedbackEntry,
} from "./entry";
export {
  isPendingFeedbackTask,
  shouldSkipWebhookForTask,
  formatMergedFeedbackCommentBody,
} from "./triage";
