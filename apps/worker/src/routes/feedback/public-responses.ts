import type { FeedbackForm } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  HTTP_BAD_REQUEST,
  HTTP_NOT_FOUND,
  HTTP_OK,
} from "./constants";
import { signFeedbackTimestamp } from "./crypto";
import type { FeedbackFormValues } from "./html-form-fields";
import { renderPublicFeedbackPage } from "./html-form-page";
import { renderFeedbackNotFoundPage, renderFeedbackThankYouPage } from "./html-pages";
import { isJsonRequest } from "./payload";

export function respondPublicNotFound(c: Context<AppEnv>): Response {
  if (isJsonRequest(c)) {
    return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  }
  return c.html(renderFeedbackNotFoundPage(), HTTP_NOT_FOUND);
}

export interface PublicThankYouOptions {
  readonly isFormPost: boolean;
  readonly embed: boolean;
  readonly taskId?: string | undefined;
  readonly entryId?: string | undefined;
}

export function respondPublicThankYou(
  c: Context<AppEnv>,
  form: FeedbackForm,
  options: PublicThankYouOptions,
): Response {
  if (!options.isFormPost && isJsonRequest(c)) {
    return c.json(
      {
        ok: true,
        status: "submitted",
        thankYouText: form.thankYouText,
        message: form.thankYouText,
        ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
        ...(options.entryId !== undefined ? { entryId: options.entryId } : {}),
      },
      HTTP_OK,
    );
  }
  return c.html(renderFeedbackThankYouPage(form, { embed: options.embed }), HTTP_OK);
}

export interface PublicRejectionOptions {
  readonly isFormPost: boolean;
  readonly embed: boolean;
  readonly status?: 400 | 403 | 429 | undefined;
  readonly message?: string | undefined;
  readonly values?: FeedbackFormValues | undefined;
}

export async function respondPublicSubmissionRejected(
  c: Context<AppEnv>,
  form: FeedbackForm,
  options: PublicRejectionOptions,
): Promise<Response> {
  const status = options.status ?? HTTP_BAD_REQUEST;
  const message = options.message ?? GENERIC_FEEDBACK_SUBMISSION_ERROR;
  if (!options.isFormPost || isJsonRequest(c)) {
    return c.json({ error: "submission_rejected", message }, status);
  }
  const config = c.get("config");
  const timestampMs = Date.now();
  const timestampSig = await signFeedbackTimestamp(form.publicId, timestampMs, config);
  return c.html(
    renderPublicFeedbackPage(form, {
      embed: options.embed,
      errorMessage: message,
      timestampMs,
      timestampSig,
      turnstileSiteKey: config.TURNSTILE_SITE_KEY,
      values: options.values,
    }),
    status,
  );
}
