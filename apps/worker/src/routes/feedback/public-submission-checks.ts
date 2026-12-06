import {
  FeedbackPublicIdSchema,
  ValidationError,
  isFeedbackIpHashBlocked,
  validateFeedbackSubmissionForForm,
  type FeedbackForm,
  type FeedbackSubmission,
} from "@bitig/core";
import { D1FeedbackStore, findFormByPublicId } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { checkFeedbackRateLimits, getClientIp } from "../../rate-limit";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  HTTP_BAD_REQUEST,
  HTTP_TOO_MANY_REQUESTS,
} from "./constants";
import { computeFeedbackIpHash, verifyFeedbackTimestamp } from "./crypto";
import type { FeedbackFormValues } from "./html-form-fields";
import {
  asOptionalString,
  hasHoneypotValue,
  isEmbedParam,
  normalizeRawSubmissionPayload,
} from "./payload";
import { respondPublicSubmissionRejected, respondPublicThankYou } from "./public-responses";
import { checkFeedbackOrigin } from "./security";

export interface LoadedPublicForm {
  readonly orgId: string;
  readonly form: FeedbackForm;
  readonly store: D1FeedbackStore;
}

/**
 * Resolves an enabled form by its public id (scoped to its organisation) and
 * registers its `allowedOrigins` for the `/f/*` CSP. Returns `undefined` when
 * the id is malformed, unknown, or the form is disabled.
 */
export async function loadPublicForm(
  c: Context<AppEnv>,
  rawPublicId: string,
): Promise<LoadedPublicForm | undefined> {
  const parsedPublicId = FeedbackPublicIdSchema.safeParse(rawPublicId);
  if (!parsedPublicId.success) {
    return undefined;
  }
  const orgId = await findFormByPublicId(c.env.DB, parsedPublicId.data);
  if (!orgId) {
    return undefined;
  }
  const store = new D1FeedbackStore({ db: c.env.DB, orgId });
  const form = await store.getFormByPublicId(parsedPublicId.data, {
    signal: c.req.raw.signal,
  });
  if (!form?.enabled) {
    return undefined;
  }
  c.set("feedbackAllowedOrigins", form.allowedOrigins);
  return { orgId, form, store };
}

export interface SubmissionState {
  readonly c: Context<AppEnv>;
  readonly loaded: LoadedPublicForm;
  readonly raw: Record<string, unknown>;
  readonly isFormPost: boolean;
  readonly embed: boolean;
  readonly candidate: Record<string, unknown>;
  readonly candidateValues: FeedbackFormValues;
}

export function buildSubmissionState(
  c: Context<AppEnv>,
  loaded: LoadedPublicForm,
  body: { readonly raw: Record<string, unknown>; readonly isFormPost: boolean },
): SubmissionState {
  const { raw } = body;
  const embed =
    isEmbedParam(c.req.query("embed")) || isEmbedParam(asOptionalString(raw.embed));
  const rawQueryPageUrl = c.req.query("pageUrl") ?? c.req.query("url");
  const candidate = normalizeRawSubmissionPayload(raw, rawQueryPageUrl);
  return {
    c,
    loaded,
    raw,
    isFormPost: body.isFormPost,
    embed,
    candidate,
    candidateValues: {
      title: asOptionalString(candidate.title),
      body: asOptionalString(candidate.body),
      category: asOptionalString(candidate.category),
      submitterName: asOptionalString(candidate.submitterName),
      submitterEmail: asOptionalString(candidate.submitterEmail),
    },
  };
}

export function respondSubmissionThankYou(state: SubmissionState): Response {
  return respondPublicThankYou(state.c, state.loaded.form, {
    isFormPost: state.isFormPost,
    embed: state.embed,
  });
}

/** Generic rejection that re-renders the form with the submitted candidate values. */
export function rejectSubmission(
  state: SubmissionState,
  status: 400 | 429 = HTTP_BAD_REQUEST,
): Promise<Response> {
  return respondPublicSubmissionRejected(state.c, state.loaded.form, {
    isFormPost: state.isFormPost,
    embed: state.embed,
    status,
    message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    values: state.candidateValues,
  });
}

export type CheapCheckResult = { readonly response: Response } | { readonly ipHash: string };

/**
 * Cheap pre-validation checks, in order: honeypot (silent drop), origin,
 * signed minimum fill time, blocked IP hash, and rate limits.
 */
export async function runCheapSubmissionChecks(state: SubmissionState): Promise<CheapCheckResult> {
  const { c, raw } = state;
  const { form } = state.loaded;
  // 1. Honeypot field — any value means a silent drop
  if (hasHoneypotValue(raw)) {
    return { response: respondSubmissionThankYou(state) };
  }
  // 2. Origin check (embeds must match allowed_origins; direct posts from Bitig host)
  if (!checkFeedbackOrigin(c, form, state.embed)) {
    return { response: await rejectSubmission(state) };
  }
  // 3. Minimum fill time (HMAC-signed timestamp; submit must be 3 s to 2 h later)
  const config = c.get("config");
  const timestampValid = await verifyFeedbackTimestamp({
    publicId: form.publicId,
    rawTimestamp: raw._ts ?? raw.timestamp,
    rawSignature: raw._sig ?? raw.signature,
    config,
  });
  if (!timestampValid) {
    return { response: await rejectSubmission(state) };
  }
  // 4. Per-form blocked IP hash (computed in-memory via HMAC)
  const clientIp = getClientIp(c);
  const ipHash = await computeFeedbackIpHash(clientIp, config);
  if (isFeedbackIpHashBlocked(form, ipHash)) {
    return { response: await rejectSubmission(state) };
  }
  // 5. Rate limits on RateLimiter DO: per IP per form (5 / 10m) and per form (60 / 1h -> 429)
  const rateLimit = await checkFeedbackRateLimits(c, form.publicId, clientIp);
  if (rateLimit.limited) {
    if (rateLimit.resetSeconds !== undefined) {
      c.header("Retry-After", String(rateLimit.resetSeconds));
    }
    return { response: await rejectSubmission(state, HTTP_TOO_MANY_REQUESTS) };
  }
  return { ipHash };
}

/** 6. Field validation; `undefined` means a `ValidationError` (other errors propagate). */
export function validateSubmission(state: SubmissionState): FeedbackSubmission | undefined {
  try {
    return validateFeedbackSubmissionForForm(state.loaded.form, state.candidate);
  } catch (err) {
    if (err instanceof ValidationError) {
      return undefined;
    }
    throw err;
  }
}
