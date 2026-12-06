import {
  FEEDBACK_PENDING_CAP,
  isHighSpamScore,
  spamScore,
  type FeedbackForm,
  type FeedbackSubmission,
} from "@bitig/core";
import type { D1FeedbackStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { getClientIp } from "../../rate-limit";
import { GENERIC_FEEDBACK_SUBMISSION_ERROR, HTTP_BAD_REQUEST } from "./constants";
import { computeFeedbackBodyHash, computeFeedbackIpHash } from "./crypto";
import { asOptionalString } from "./payload";
import { verifyTurnstileToken } from "./turnstile";

// ---------------------------------------------------------------------------
// Abuse Protection Hook (extended in BIT-178)
// ---------------------------------------------------------------------------

export interface FeedbackAbuseCheckContext {
  readonly c: Context<AppEnv>;
  readonly form: FeedbackForm;
  readonly submission: FeedbackSubmission;
  readonly rawBody: Readonly<Record<string, unknown>>;
  readonly feedbackStore: D1FeedbackStore;
  readonly ipHash?: string | undefined;
  readonly bodyHash?: string | undefined;
}

export type FeedbackAbuseCheckResult =
  | {
      readonly status: "allow";
      readonly spamScore?: number | undefined;
      readonly ipHash?: string | undefined;
      readonly bodyHash?: string | undefined;
    }
  | {
      readonly status: "spam";
      readonly spamScore: number;
      readonly ipHash?: string | undefined;
      readonly bodyHash?: string | undefined;
    }
  | {
      readonly status: "drop";
    }
  | {
      readonly status: "reject";
      readonly httpStatus?: 400 | 403 | 429 | undefined;
      readonly message?: string | undefined;
    };

export type FeedbackAbuseCheckHook = (
  ctx: FeedbackAbuseCheckContext,
) => Promise<FeedbackAbuseCheckResult> | FeedbackAbuseCheckResult;

let activeFeedbackAbuseCheckHook: FeedbackAbuseCheckHook | undefined;

/**
 * Registers or clears a custom abuse-check hook before task creation.
 */
export function setFeedbackAbuseCheckHook(hook?: FeedbackAbuseCheckHook): void {
  activeFeedbackAbuseCheckHook = hook;
}

function genericReject(): FeedbackAbuseCheckResult {
  return {
    status: "reject",
    httpStatus: HTTP_BAD_REQUEST,
    message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
  };
}

/** Turnstile: per-form switch; skipped when no TURNSTILE_SECRET_KEY is configured. */
async function passesTurnstile(
  ctx: FeedbackAbuseCheckContext,
  clientIp: string,
  signal: AbortSignal,
): Promise<boolean> {
  const turnstileSecretKey = ctx.c.get("config").TURNSTILE_SECRET_KEY.trim();
  if (!ctx.form.turnstile || turnstileSecretKey.length === 0) {
    return true;
  }
  const rawToken =
    asOptionalString(ctx.rawBody["cf-turnstile-response"]) ??
    asOptionalString(ctx.rawBody.turnstileToken) ??
    "";
  return verifyTurnstileToken({
    secretKey: turnstileSecretKey,
    token: rawToken,
    remoteIp: clientIp,
    signal,
  });
}

/**
 * Runs post-validation abuse checks (pending cap, duplicate guard, Turnstile,
 * and core spam score) on `POST /f/:publicId` (#BIT-178).
 */
export async function runFeedbackAbuseChecks(
  ctx: FeedbackAbuseCheckContext,
): Promise<FeedbackAbuseCheckResult> {
  if (activeFeedbackAbuseCheckHook) {
    return activeFeedbackAbuseCheckHook(ctx);
  }

  const config = ctx.c.get("config");
  const signal = ctx.c.req.raw.signal;
  const clientIp = getClientIp(ctx.c);
  const ipHash = ctx.ipHash ?? (await computeFeedbackIpHash(clientIp, config));
  const bodyHash =
    ctx.bodyHash ?? (await computeFeedbackBodyHash(ctx.submission.title, ctx.submission.body));

  // Pending cap: refuse when the form already has 500 pending entries
  const pendingCount = await ctx.feedbackStore.getPendingCount(ctx.form.id, { signal });
  if (pendingCount >= FEEDBACK_PENDING_CAP) {
    return genericReject();
  }

  // Duplicate guard: same ip_hash and body_hash within 24 h is silently dropped
  const isDuplicate = await ctx.feedbackStore.hasDuplicateEntry(
    { formId: ctx.form.id, ipHash, bodyHash },
    { signal },
  );
  if (isDuplicate) {
    return { status: "drop" };
  }

  if (!(await passesTurnstile(ctx, clientIp, signal))) {
    return genericReject();
  }

  // Spam score from core: high scores are recorded with outcome "spam" and create no task
  const score = spamScore(ctx.submission, ctx.form);
  return {
    status: isHighSpamScore(score) ? "spam" : "allow",
    spamScore: score,
    ipHash,
    bodyHash,
  };
}
