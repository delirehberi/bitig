/**
 * Feedback form field toggles and per-field Zod schemas (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import {
  DEFAULT_FEEDBACK_EMAIL_MODE,
  FEEDBACK_ACCENT_COLOR_PATTERN,
  FEEDBACK_ALLOWED_ORIGINS_MAX_COUNT,
  FEEDBACK_BANNED_WORDS_MAX_COUNT,
  FEEDBACK_BANNED_WORD_MAX,
  FEEDBACK_BLOCKED_IP_HASHES_MAX_COUNT,
  FEEDBACK_CATEGORIES_MAX_COUNT,
  FEEDBACK_CATEGORY_MAX,
  FEEDBACK_EMAIL_MODES,
  FEEDBACK_ENTRY_OUTCOMES,
  FEEDBACK_FORM_INTRO_MAX,
  FEEDBACK_FORM_NAME_MAX,
  FEEDBACK_FORM_TITLE_MAX,
  FEEDBACK_HASH_MAX,
  FEEDBACK_NAME_MODES,
  FEEDBACK_PUBLIC_ID_MAX,
  FEEDBACK_PUBLIC_ID_MIN,
  FEEDBACK_PUBLIC_ID_PATTERN,
  FEEDBACK_THANK_YOU_TEXT_MAX,
} from "./constants";
import { normalizeAllowedOrigin, sanitizePlainText, sanitizeSingleLinePlainText } from "./text";

// ---------------------------------------------------------------------------
// Plain-text schema builders (module-internal; not re-exported from the index)
// ---------------------------------------------------------------------------

export const PlainSingleLineSchema = (max: number, label: string) =>
  z
    .string()
    .transform(sanitizeSingleLinePlainText)
    .pipe(z.string().min(1, `${label} must not be empty`).max(max));

export const PlainMultiLineSchema = (max: number, label: string) =>
  z
    .string()
    .transform(sanitizePlainText)
    .pipe(z.string().min(1, `${label} must not be empty`).max(max));

const OptionalPlainMultiLineSchema = (max: number) =>
  z
    .string()
    .transform(sanitizePlainText)
    .pipe(z.string().max(max));

// ---------------------------------------------------------------------------
// Form Field Toggles & Schemas
// ---------------------------------------------------------------------------

export const FeedbackEmailModeSchema = z.enum(FEEDBACK_EMAIL_MODES);
export const FeedbackNameModeSchema = z.enum(FEEDBACK_NAME_MODES);
export const FeedbackEntryOutcomeSchema = z.enum(FEEDBACK_ENTRY_OUTCOMES);

/**
 * Name field toggle: accepts boolean (`true` = optional, `false` = off) or
 * `"off" | "optional" | "required"` and normalizes to boolean in `FeedbackFields`
 * while preserving `"required"` when used via `FeedbackNameFieldToggleSchema`.
 * Wait: let's store `boolean` on `FeedbackFields.name` (default `false`) and also accept `"off" | "optional" | "required"` on input!
 */
export const FeedbackNameToggleInputSchema = z
  .union([z.boolean(), FeedbackNameModeSchema])
  .transform((val): boolean => (typeof val === "boolean" ? val : val !== "off"));

export const FeedbackCategoryOptionSchema = PlainSingleLineSchema(
  FEEDBACK_CATEGORY_MAX,
  "Category option",
);

export const FeedbackCategoriesSchema = z
  .array(FeedbackCategoryOptionSchema)
  .max(FEEDBACK_CATEGORIES_MAX_COUNT)
  .refine(
    (categories) => new Set(categories.map((c) => c.toLowerCase())).size === categories.length,
    { message: "Category options must be unique" },
  );

export const FeedbackBannedWordSchema = PlainSingleLineSchema(
  FEEDBACK_BANNED_WORD_MAX,
  "Banned word",
).transform((w) => w.toLowerCase());

export const FeedbackBannedWordsSchema = z
  .array(FeedbackBannedWordSchema)
  .max(FEEDBACK_BANNED_WORDS_MAX_COUNT)
  .transform((words) => [...new Set(words)]);

export const FeedbackBlockedIpHashSchema = PlainSingleLineSchema(
  FEEDBACK_HASH_MAX,
  "Blocked IP hash",
).transform((h) => h.toLowerCase());

export const FeedbackBlockedIpHashesSchema = z
  .array(FeedbackBlockedIpHashSchema)
  .max(FEEDBACK_BLOCKED_IP_HASHES_MAX_COUNT)
  .transform((hashes) => [...new Set(hashes)]);

export const FeedbackFieldsSchema = z.strictObject({
  email: FeedbackEmailModeSchema.default(DEFAULT_FEEDBACK_EMAIL_MODE),
  name: FeedbackNameToggleInputSchema.default(false),
  categories: FeedbackCategoriesSchema.default([]),
  bannedWords: FeedbackBannedWordsSchema.exactOptional(),
  blockedIpHashes: FeedbackBlockedIpHashesSchema.exactOptional(),
});

export const DEFAULT_FEEDBACK_FIELDS: z.output<typeof FeedbackFieldsSchema> = {
  email: DEFAULT_FEEDBACK_EMAIL_MODE,
  name: false,
  categories: [],
};

export const FeedbackPublicIdSchema = z
  .string()
  .trim()
  .min(FEEDBACK_PUBLIC_ID_MIN)
  .max(FEEDBACK_PUBLIC_ID_MAX)
  .regex(
    FEEDBACK_PUBLIC_ID_PATTERN,
    "Feedback public ID must be 16-64 URL-safe characters (letters, digits, '-' or '_')",
  );

export const FeedbackAllowedOriginSchema = z
  .string()
  .transform((raw, ctx): string => {
    const normalized = normalizeAllowedOrigin(raw);
    if (normalized === null) {
      ctx.addIssue({
        code: "custom",
        message: "Allowed origin must be an http(s) origin such as https://example.com",
      });
      return z.NEVER;
    }
    return normalized;
  });

export const FeedbackAllowedOriginsSchema = z
  .array(FeedbackAllowedOriginSchema)
  .max(FEEDBACK_ALLOWED_ORIGINS_MAX_COUNT)
  .refine((origins) => new Set(origins).size === origins.length, {
    message: "Allowed origins must be unique",
  });

export const FeedbackAccentColorSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    FEEDBACK_ACCENT_COLOR_PATTERN,
    "Accent colour must be a hex colour such as #2563eb or #fff",
  );

export const FeedbackFormNameSchema = PlainSingleLineSchema(
  FEEDBACK_FORM_NAME_MAX,
  "Feedback form name",
);
export const FeedbackFormTitleSchema = PlainSingleLineSchema(
  FEEDBACK_FORM_TITLE_MAX,
  "Feedback form title",
);
export const FeedbackFormIntroSchema = OptionalPlainMultiLineSchema(FEEDBACK_FORM_INTRO_MAX);
export const FeedbackThankYouTextSchema = PlainMultiLineSchema(
  FEEDBACK_THANK_YOU_TEXT_MAX,
  "Thank-you text",
);
