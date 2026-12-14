/**
 * Why a run ended or stalled (#BIT-459): a category Bitig derives with code plus the thread's own text.
 * Provider failover keeps its finer classes in `run-failure.ts`; these categories are for stall
 * detection and for what a person is shown.
 */
import { z } from "zod";
import { isProviderEntityNotFoundMessage, isProviderUsageLimitMessage } from "./run-failure";
import { TimestampSchema } from "./schemas";

/**
 * `quota`: usage limit, rate limit, 429 or no credit. `auth`: the provider needs a sign-in or rejected
 * the key. `context_length`: the prompt no longer fits the model. `other`: any other error, and every
 * run that ended or went quiet without an error.
 */
const RUN_END_CATEGORIES = ["quota", "auth", "context_length", "other"] as const;
export type RunEndCategory = (typeof RUN_END_CATEGORIES)[number];

const RUN_END_TEXT_MAX = 1000;

export const RunEndReasonSchema = z.strictObject({
  category: z.enum(RUN_END_CATEGORIES),
  /** The thread's last error or message, unchanged apart from truncation. */
  text: z.string().trim().min(1).max(RUN_END_TEXT_MAX),
  /** When Bitig read it from the thread. */
  at: TimestampSchema,
});
export type RunEndReason = z.output<typeof RunEndReasonSchema>;

/** How a thread's latest turn ended, before it is stored. */
export interface TurnEnd {
  readonly text: string;
  /** Whether the text reports an error; an agent's ordinary reply is never searched for error words. */
  readonly isError: boolean;
}

/** Checked in order: a context error often names a "limit" too, and a 429 body may mention the account. */
const CATEGORY_PATTERNS: readonly (readonly [RunEndCategory, RegExp])[] = [
  [
    "context_length",
    /context[ _](?:length|window|limit)|maximum context|(?:prompt|input) is too long|too many (?:input )?tokens/i,
  ],
  [
    "quota",
    /\b429\b|too many requests|quota|(?:usage|rate)[ _-]?limit|limit (?:reached|exceeded)|(?:hit|reached) your [^\n]*limit|\bcredits?\b|billing|resource[ _]exhausted/i,
  ],
  [
    "auth",
    /\b401\b|unauthori[sz]ed|unauthenticated|authenticat|(?:invalid|incorrect) api key|not logged in|\/login\b|sign.?in expired|token.*expired/i,
  ],
];

/** The category of an error text. */
export function classifyRunEnd(errorText: string): RunEndCategory {
  return CATEGORY_PATTERNS.find(([, pattern]) => pattern.test(errorText))?.[0] ?? "other";
}

export function toRunEndReason(end: TurnEnd, at: string): RunEndReason {
  const text = end.text.trim();
  return {
    category: end.isError ? classifyRunEnd(text) : "other",
    text: text.length <= RUN_END_TEXT_MAX ? text : `${text.slice(0, RUN_END_TEXT_MAX - 1).trimEnd()}…`,
    at,
  };
}

/** Whole messages a provider CLI ends a turn with. Anchored at both ends, so prose about an error never matches. */
const PROVIDER_ERROR_MESSAGES: readonly RegExp[] = [
  /^(?:you['’]ve|you have) (?:hit|reached) your (?:[\w-]+ ){0,2}limit(?:\s*[·∙.]\s*(?:resets?|try again|upgrade|visit)\b[^\n]*)?\.?$/i,
  /^claude(?: ai)? usage limit reached(?:\|\d+)?\.?$/i,
  /^credit balance is too low\.?$/i,
  /^(?:invalid api key|not logged in|oauth token (?:has )?expired)(?:\s*·[^\n]*)?\.?$/i,
  /^prompt is too long(?::[^\n]*)?\.?$/i,
  /^(?:failed to authenticate\.\s*)?api error:\s*\d{3}(?:\s+overloaded\b[^\n]*|\s*\{[\s\S]*\})?(?:\s*·[^\n]*)?$/i,
];

/**
 * Whether `text` is a provider's error message and nothing else. Applied to the last message of a turn
 * that reports success, where an agent may well discuss the same error.
 */
export function isProviderErrorMessage(text: string): boolean {
  const message = text.trim();
  return (
    isProviderUsageLimitMessage(message) ||
    isProviderEntityNotFoundMessage(message) ||
    PROVIDER_ERROR_MESSAGES.some((pattern) => pattern.test(message))
  );
}
