/**
 * FeedbackEntry builders & helpers (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { defaultRuntimeDeps, toTimestamp, type RuntimeDeps } from "../../runtime/ids";
import { parseOrThrow } from "../errors";
import { CreateFeedbackEntryInputSchema, FeedbackEntrySchema } from "./submission-schemas";
import type { CreateFeedbackEntryInput, FeedbackEntry } from "./types";
import { setIfDefined } from "./utils";

export function cloneFeedbackEntry(entry: FeedbackEntry): FeedbackEntry {
  return { ...entry };
}

export function buildFeedbackEntry(
  input: CreateFeedbackEntryInput,
  deps: RuntimeDeps = defaultRuntimeDeps,
): FeedbackEntry {
  const parsed = parseOrThrow(CreateFeedbackEntryInputSchema, input, "createFeedbackEntry");
  const now = toTimestamp(deps.clock());

  const entry: FeedbackEntry = {
    id: parsed.id ?? deps.generateId(),
    taskId: parsed.taskId,
    formId: parsed.formId,
    orgId: parsed.orgId,
    projectId: parsed.projectId,
    outcome: parsed.outcome,
    spamScore: parsed.spamScore,
    createdAt: now,
  };

  setIfDefined(entry, "category", parsed.category);
  setIfDefined(entry, "submitterEmail", parsed.submitterEmail);
  setIfDefined(entry, "submitterName", parsed.submitterName);
  setIfDefined(entry, "pageUrl", parsed.pageUrl);
  setIfDefined(entry, "ipHash", parsed.ipHash);
  setIfDefined(entry, "bodyHash", parsed.bodyHash);
  setIfDefined(entry, "userAgent", parsed.userAgent);
  setIfDefined(entry, "reviewedBy", parsed.reviewedBy);
  setIfDefined(entry, "reviewedAt", parsed.reviewedAt);

  return parseOrThrow(FeedbackEntrySchema, entry, "createFeedbackEntry result");
}
