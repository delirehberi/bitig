/**
 * Feedback form constants & limits (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */

export const FEEDBACK_LABEL = "feedback" as const;
export const FEEDBACK_ACTOR_PREFIX = "feedback:" as const;

export const FEEDBACK_EMAIL_MODES = ["off", "optional", "required"] as const;
export const DEFAULT_FEEDBACK_EMAIL_MODE: (typeof FEEDBACK_EMAIL_MODES)[number] = "optional";

export const FEEDBACK_NAME_MODES = ["off", "optional", "required"] as const;

export const FEEDBACK_ENTRY_OUTCOMES = [
  "pending",
  "approved",
  "rejected",
  "spam",
  "merged",
] as const;
export const DEFAULT_FEEDBACK_ENTRY_OUTCOME: (typeof FEEDBACK_ENTRY_OUTCOMES)[number] = "pending";

export const FEEDBACK_FORM_NAME_MAX = 120;
export const FEEDBACK_FORM_TITLE_MAX = 200;
export const FEEDBACK_FORM_INTRO_MAX = 2_000;
export const FEEDBACK_THANK_YOU_TEXT_MAX = 500;
export const DEFAULT_FEEDBACK_THANK_YOU_TEXT = "Thank you for your feedback.";
export const DEFAULT_FEEDBACK_ENABLED = true;
export const DEFAULT_FEEDBACK_TURNSTILE = true;

export const FEEDBACK_PUBLIC_ID_MIN = 16;
export const FEEDBACK_PUBLIC_ID_MAX = 64;
export const FEEDBACK_PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export const FEEDBACK_CATEGORY_MAX = 64;
export const FEEDBACK_CATEGORIES_MAX_COUNT = 10;

export const FEEDBACK_ALLOWED_ORIGIN_MAX = 512;
export const FEEDBACK_ALLOWED_ORIGINS_MAX_COUNT = 20;

export const FEEDBACK_BANNED_WORD_MAX = 100;
export const FEEDBACK_BANNED_WORDS_MAX_COUNT = 200;

export const FEEDBACK_BLOCKED_IP_HASHES_MAX_COUNT = 1_000;

export const FEEDBACK_ACCENT_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const FEEDBACK_SUBMISSION_TITLE_MAX = 200;
export const FEEDBACK_SUBMISSION_BODY_MAX = 5_000;
export const FEEDBACK_SUBMITTER_NAME_MAX = 120;
export const FEEDBACK_SUBMITTER_EMAIL_MAX = 320;
export const FEEDBACK_USER_AGENT_MAX = 300;
export const FEEDBACK_HASH_MAX = 128;

export const FEEDBACK_PENDING_CAP = 500;
export const FEEDBACK_MIN_FILL_MS = 3_000;
export const FEEDBACK_MAX_FILL_MS = 2 * 60 * 60 * 1_000;
export const FEEDBACK_DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1_000;
export const FEEDBACK_PURGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

/** Score at or above which a submission is classified as high-confidence spam. */
export const FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD = 100;
/** Number of links in a submission that triggers a high spam score on its own. */
export const FEEDBACK_SPAM_HIGH_LINK_COUNT = 3;
