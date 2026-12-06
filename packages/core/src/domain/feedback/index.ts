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
  FEEDBACK_ACTOR_PREFIX,
  FEEDBACK_EMAIL_MODES,
  DEFAULT_FEEDBACK_EMAIL_MODE,
  FEEDBACK_NAME_MODES,
  FEEDBACK_ENTRY_OUTCOMES,
  DEFAULT_FEEDBACK_ENTRY_OUTCOME,
  FEEDBACK_FORM_NAME_MAX,
  FEEDBACK_FORM_TITLE_MAX,
  FEEDBACK_FORM_INTRO_MAX,
  FEEDBACK_THANK_YOU_TEXT_MAX,
  DEFAULT_FEEDBACK_THANK_YOU_TEXT,
  DEFAULT_FEEDBACK_ENABLED,
  DEFAULT_FEEDBACK_TURNSTILE,
  FEEDBACK_PUBLIC_ID_MIN,
  FEEDBACK_PUBLIC_ID_MAX,
  FEEDBACK_PUBLIC_ID_PATTERN,
  FEEDBACK_CATEGORY_MAX,
  FEEDBACK_CATEGORIES_MAX_COUNT,
  FEEDBACK_ALLOWED_ORIGIN_MAX,
  FEEDBACK_ALLOWED_ORIGINS_MAX_COUNT,
  FEEDBACK_BANNED_WORD_MAX,
  FEEDBACK_BANNED_WORDS_MAX_COUNT,
  FEEDBACK_BLOCKED_IP_HASHES_MAX_COUNT,
  FEEDBACK_ACCENT_COLOR_PATTERN,
  FEEDBACK_SUBMISSION_TITLE_MAX,
  FEEDBACK_SUBMISSION_BODY_MAX,
  FEEDBACK_SUBMITTER_NAME_MAX,
  FEEDBACK_SUBMITTER_EMAIL_MAX,
  FEEDBACK_USER_AGENT_MAX,
  FEEDBACK_HASH_MAX,
  FEEDBACK_PENDING_CAP,
  FEEDBACK_MIN_FILL_MS,
  FEEDBACK_MAX_FILL_MS,
  FEEDBACK_DUPLICATE_WINDOW_MS,
  FEEDBACK_PURGE_RETENTION_MS,
  FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD,
  FEEDBACK_SPAM_HIGH_LINK_COUNT,
} from "./constants";
export {
  sanitizePlainText,
  sanitizeSingleLinePlainText,
  normalizeAllowedOrigin,
} from "./text";
export {
  FeedbackEmailModeSchema,
  FeedbackNameModeSchema,
  FeedbackEntryOutcomeSchema,
  FeedbackNameToggleInputSchema,
  FeedbackCategoryOptionSchema,
  FeedbackCategoriesSchema,
  FeedbackBannedWordSchema,
  FeedbackBannedWordsSchema,
  FeedbackBlockedIpHashSchema,
  FeedbackBlockedIpHashesSchema,
  FeedbackFieldsSchema,
  DEFAULT_FEEDBACK_FIELDS,
  FeedbackPublicIdSchema,
  FeedbackAllowedOriginSchema,
  FeedbackAllowedOriginsSchema,
  FeedbackAccentColorSchema,
  FeedbackFormNameSchema,
  FeedbackFormTitleSchema,
  FeedbackFormIntroSchema,
  FeedbackThankYouTextSchema,
} from "./field-schemas";
export {
  FeedbackFormSchema,
  CreateFeedbackFormInputSchema,
  UpdateFeedbackFormInputSchema,
} from "./form-schemas";
export {
  FeedbackSubmissionTitleSchema,
  FeedbackSubmissionBodySchema,
  FeedbackSubmitterEmailSchema,
  FeedbackSubmitterNameSchema,
  FeedbackPageUrlSchema,
  FeedbackSubmissionInputSchema,
  FeedbackEntrySchema,
  CreateFeedbackEntryInputSchema,
  MergeTaskFeedbackInputSchema,
} from "./submission-schemas";
export type {
  FeedbackEmailMode,
  FeedbackNameMode,
  FeedbackEntryOutcome,
  FeedbackFields,
  FeedbackFieldsInput,
  FeedbackForm,
  CreateFeedbackFormInput,
  ParsedCreateFeedbackFormInput,
  UpdateFeedbackFormInput,
  ParsedUpdateFeedbackFormInput,
  FeedbackSubmissionInput,
  FeedbackSubmission,
  FeedbackEntry,
  CreateFeedbackEntryInput,
  ParsedCreateFeedbackEntryInput,
  SpamScoreSubmissionInput,
  SpamScoreFormConfig,
  SpamScoreBreakdown,
  FeedbackFormTaskConfig,
  FeedbackBlockedIpConfig,
  MergeTaskFeedbackInput,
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
