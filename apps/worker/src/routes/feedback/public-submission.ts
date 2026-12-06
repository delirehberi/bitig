import {
  feedbackTaskActor,
  spamScore,
  taskFromFeedbackSubmission,
  type FeedbackSubmission,
  type StorageProvider,
} from "@bitig/core";
import { D1Storage } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../../realtime";
import { runFeedbackAbuseChecks } from "./abuse";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  HTTP_BAD_REQUEST,
} from "./constants";
import { computeFeedbackBodyHash } from "./crypto";
import { parsePublicSubmissionBody } from "./payload";
import {
  respondPublicNotFound,
  respondPublicSubmissionRejected,
  respondPublicThankYou,
} from "./public-responses";
import {
  buildSubmissionState,
  loadPublicForm,
  rejectSubmission,
  respondSubmissionThankYou,
  runCheapSubmissionChecks,
  validateSubmission,
  type SubmissionState,
} from "./public-submission-checks";

interface SubmissionHashes {
  readonly ipHash: string;
  readonly bodyHash: string;
}

function resolveSubmissionStorage(c: Context<AppEnv>, orgId: string): StorageProvider {
  if (c.get("customStorageFactory")) {
    return c.get("storage");
  }
  return withRealtimeBroadcast(
    new D1Storage({ db: c.env.DB, bucket: c.env.ATTACHMENTS, orgId }),
    (event) => publishRealtimeEvent(c.env, event, orgId),
  );
}

function buildEntryDetails(
  c: Context<AppEnv>,
  submission: FeedbackSubmission,
  hashes: SubmissionHashes,
) {
  const userAgent = c.req.header("user-agent")?.trim();
  return {
    ...(submission.category !== undefined ? { category: submission.category } : {}),
    ...(submission.submitterEmail !== undefined
      ? { submitterEmail: submission.submitterEmail }
      : {}),
    ...(submission.submitterName !== undefined
      ? { submitterName: submission.submitterName }
      : {}),
    ...(submission.pageUrl !== undefined ? { pageUrl: submission.pageUrl } : {}),
    ipHash: hashes.ipHash,
    bodyHash: hashes.bodyHash,
    ...(userAgent !== undefined && userAgent.length > 0 ? { userAgent } : {}),
  };
}

/** High spam score: record in feedback_entries with outcome "spam" and create NO task. */
async function recordSpamSubmission(
  state: SubmissionState,
  submission: FeedbackSubmission,
  hashes: SubmissionHashes,
  score: number,
): Promise<Response> {
  const { c } = state;
  const { form, store } = state.loaded;
  await store.createEntry(
    {
      taskId: null,
      formId: form.id,
      outcome: "spam",
      ...buildEntryDetails(c, submission, hashes),
      spamScore: score,
    },
    { signal: c.req.raw.signal },
  );
  return respondSubmissionThankYou(state);
}

async function createFeedbackTask(
  state: SubmissionState,
  submission: FeedbackSubmission,
  hashes: SubmissionHashes,
  abuseSpamScore: number | undefined,
): Promise<Response> {
  const { c } = state;
  const { form, store, orgId } = state.loaded;
  const signal = c.req.raw.signal;
  const storage = resolveSubmissionStorage(c, orgId);
  const task = await storage.saveTask(taskFromFeedbackSubmission(form, submission), {
    actor: feedbackTaskActor(form),
    signal,
  });
  const entry = await store.createEntry(
    {
      taskId: task.id,
      formId: form.id,
      outcome: "pending",
      ...buildEntryDetails(c, submission, hashes),
      spamScore: abuseSpamScore ?? spamScore(submission, form),
    },
    { signal },
  );
  await store.recordFormSubmission(form.id, { signal });
  return respondPublicThankYou(c, form, {
    isFormPost: state.isFormPost,
    embed: state.embed,
    taskId: task.id,
    entryId: entry.id,
  });
}

/** 7. Pending cap, duplicate guard, Turnstile siteverify, and core spam score (#BIT-178). */
async function processValidatedSubmission(
  state: SubmissionState,
  submission: FeedbackSubmission,
  ipHash: string,
): Promise<Response> {
  const { c } = state;
  const { form, store } = state.loaded;
  const bodyHash = await computeFeedbackBodyHash(submission.title, submission.body);
  const abuseResult = await runFeedbackAbuseChecks({
    c,
    form,
    submission,
    rawBody: state.raw,
    feedbackStore: store,
    ipHash,
    bodyHash,
  });
  if (abuseResult.status === "drop") {
    return respondSubmissionThankYou(state);
  }
  if (abuseResult.status === "reject") {
    return respondPublicSubmissionRejected(c, form, {
      isFormPost: state.isFormPost,
      embed: state.embed,
      status: abuseResult.httpStatus ?? HTTP_BAD_REQUEST,
      message: abuseResult.message ?? GENERIC_FEEDBACK_SUBMISSION_ERROR,
      values: {
        title: submission.title,
        body: submission.body,
        category: submission.category,
        submitterName: submission.submitterName,
        submitterEmail: submission.submitterEmail,
      },
    });
  }
  const hashes = {
    ipHash: abuseResult.ipHash ?? ipHash,
    bodyHash: abuseResult.bodyHash ?? bodyHash,
  };
  if (abuseResult.status === "spam") {
    return recordSpamSubmission(state, submission, hashes, abuseResult.spamScore);
  }
  return createFeedbackTask(state, submission, hashes, abuseResult.spamScore);
}

/** `POST /f/:publicId` — the public feedback submission pipeline. */
export async function handlePublicSubmission(
  c: Context<AppEnv>,
  rawPublicId: string,
): Promise<Response> {
  const loaded = await loadPublicForm(c, rawPublicId);
  if (!loaded) {
    return respondPublicNotFound(c);
  }
  const parsedBody = await parsePublicSubmissionBody(c);
  if (!parsedBody.ok) {
    return c.json(
      { error: "submission_rejected", message: GENERIC_FEEDBACK_SUBMISSION_ERROR },
      HTTP_BAD_REQUEST,
    );
  }
  const state = buildSubmissionState(c, loaded, parsedBody);
  const cheapChecks = await runCheapSubmissionChecks(state);
  if ("response" in cheapChecks) {
    return cheapChecks.response;
  }
  const submission = validateSubmission(state);
  if (!submission) {
    return rejectSubmission(state);
  }
  return processValidatedSubmission(state, submission, cheapChecks.ipHash);
}
