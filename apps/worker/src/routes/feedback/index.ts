import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { feedbackFormsRouter } from "./forms-router";
import { projectFeedbackFormsRouter } from "./project-forms-router";
import { taskFeedbackRouter } from "./task-feedback-router";

export {
  runFeedbackAbuseChecks,
  setFeedbackAbuseCheckHook,
  type FeedbackAbuseCheckContext,
  type FeedbackAbuseCheckHook,
  type FeedbackAbuseCheckResult,
} from "./abuse";
export {
  runScheduledFeedbackCleanup,
  type FeedbackCleanupOptions,
} from "./cleanup";
export { GENERIC_FEEDBACK_SUBMISSION_ERROR } from "./constants";
export {
  computeFeedbackBodyHash,
  computeFeedbackIpHash,
  resolveFeedbackHmacSecret,
  signFeedbackTimestamp,
  verifyFeedbackTimestamp,
} from "./crypto";
export {
  buildFeedbackPublicPath,
  buildFeedbackPublicUrl,
  formatFeedbackFormResponse,
  formatTaskFeedbackEntryResponse,
  type FeedbackFormResponse,
  type TaskFeedbackEntryResponse,
  type TaskFeedbackFormSummary,
} from "./format";
export { feedbackFormsRouter } from "./forms-router";
export {
  renderPublicFeedbackPage,
  type RenderPublicFeedbackPageOptions,
} from "./html-form-page";
export {
  renderFeedbackPrivacyPage,
  renderFeedbackThankYouPage,
} from "./html-pages";
export { escapeHtml } from "./html-shared";
export { projectFeedbackFormsRouter } from "./project-forms-router";
export { publicFeedbackRouter } from "./public-router";
export {
  applyPublicFeedbackSecurityHeaders,
  buildPublicFeedbackCsp,
  checkFeedbackOrigin,
} from "./security";
export {
  markTaskFeedbackApproved,
  taskFeedbackRouter,
} from "./task-feedback-router";
export {
  setTurnstileFetch,
  verifyTurnstileToken,
  type TurnstileFetchFn,
} from "./turnstile";

export const feedbackRouter = new Hono<AppEnv>()
  .route("/projects", projectFeedbackFormsRouter)
  .route("/feedback-forms", feedbackFormsRouter)
  .route("/tasks", taskFeedbackRouter);
