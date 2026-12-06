/**
 * Submission validation against a form and task-from-submission mapping (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import { DESCRIPTION_MAX, LABELS_MAX_COUNT, LABEL_MAX, TASK_ACTOR_MAX, TASK_TITLE_MAX } from "../constants";
import { parseOrThrow } from "../errors";
import { CreateTaskInputSchema } from "../schemas";
import type { CreateTaskInput } from "../types";
import { FEEDBACK_ACTOR_PREFIX, FEEDBACK_LABEL } from "./constants";
import { FeedbackFormNameSchema } from "./field-schemas";
import { FeedbackSubmissionInputSchema } from "./submission-schemas";
import { sanitizeSingleLinePlainText } from "./text";
import type {
  FeedbackFields,
  FeedbackForm,
  FeedbackFormTaskConfig,
  FeedbackSubmission,
  FeedbackSubmissionInput,
} from "./types";

type SubmissionIssue = z.core.$ZodIssue;

function customIssue(path: string, message: string, input: unknown): SubmissionIssue {
  return { code: "custom", path: [path], message, input };
}

function emailIssues(mode: FeedbackFields["email"], email: string | undefined): SubmissionIssue[] {
  if (mode === "off" && email !== undefined) {
    return [customIssue("submitterEmail", "Email is not enabled on this form", email)];
  }
  if (mode === "required" && email === undefined) {
    return [customIssue("submitterEmail", "Email is required", undefined)];
  }
  return [];
}

function nameIssues(nameEnabled: boolean, name: string | undefined): SubmissionIssue[] {
  if (!nameEnabled && name !== undefined) {
    return [customIssue("submitterName", "Name is not enabled on this form", name)];
  }
  return [];
}

function categoryIssues(
  categories: readonly string[],
  category: string | undefined,
): SubmissionIssue[] {
  if (category === undefined) return [];
  if (categories.length === 0) {
    return [customIssue("category", "Categories are not enabled on this form", category)];
  }
  if (!categories.includes(category)) {
    return [customIssue("category", "Category must be one of the form's configured options", category)];
  }
  return [];
}

/**
 * Validates a submission against both `FeedbackSubmissionInputSchema` and the
 * target form's field toggle rules (`email`, `name`, `categories`).
 */
export function validateFeedbackSubmissionForForm(
  form: Pick<FeedbackForm, "fields">,
  input: unknown,
): FeedbackSubmission {
  const parsed = parseOrThrow(FeedbackSubmissionInputSchema, input, "feedbackSubmission");
  const issues: SubmissionIssue[] = [
    ...emailIssues(form.fields.email, parsed.submitterEmail),
    ...nameIssues(form.fields.name, parsed.submitterName),
    ...categoryIssues(form.fields.categories, parsed.category),
  ];

  if (issues.length > 0) {
    parseOrThrow(
      z.never(),
      input,
      `feedbackSubmission: ${issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }

  return parsed;
}

/**
 * Formats the actor name attributed to a feedback submission (`feedback:<form name>`),
 * truncated to `TASK_ACTOR_MAX`.
 */
export function feedbackTaskActor(form: Pick<FeedbackForm, "name">): string {
  const cleanName = sanitizeSingleLinePlainText(form.name);
  const raw = `${FEEDBACK_ACTOR_PREFIX}${cleanName.length > 0 ? cleanName : "form"}`;
  return raw.slice(0, TASK_ACTOR_MAX);
}

function mergeFeedbackLabels(defaultLabels: readonly string[] | undefined): string[] {
  const seen = new Set<string>([FEEDBACK_LABEL]);
  const labels: string[] = [FEEDBACK_LABEL];
  for (const raw of defaultLabels ?? []) {
    const trimmed = raw.trim().slice(0, LABEL_MAX);
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    labels.push(trimmed);
    if (labels.length >= LABELS_MAX_COUNT) break;
  }
  return labels;
}

function formatQuoteBlock(body: string): string {
  return body
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}

/**
 * Builds a validated `CreateTaskInput` from a feedback form and a visitor submission:
 * - `pendingApproval: true`
 * - `labels`: `["feedback", ...form.defaultLabels]` (deduplicated)
 * - `priority`: `form.defaultPriority` when configured
 * - `description`: submission body inside a Markdown quote block, followed by a
 *   metadata footer (`Form`, optional `Category`, optional `Page URL`).
 * - Never includes `submitterEmail` (or `submitterName`) in the task text.
 */
export function taskFromFeedbackSubmission(
  form: FeedbackFormTaskConfig,
  submission: FeedbackSubmissionInput,
): CreateTaskInput {
  const validSubmission = form.fields
    ? validateFeedbackSubmissionForForm({ fields: form.fields }, submission)
    : parseOrThrow(FeedbackSubmissionInputSchema, submission, "taskFromFeedbackSubmission");

  const formName = sanitizeSingleLinePlainText(form.name);
  if (formName.length === 0) {
    parseOrThrow(FeedbackFormNameSchema, form.name, "taskFromFeedbackSubmission form.name");
  }

  const footerLines: string[] = [`- **Form:** ${formName}`];
  if (validSubmission.category !== undefined) {
    footerLines.push(`- **Category:** ${validSubmission.category}`);
  }
  if (validSubmission.pageUrl !== undefined) {
    footerLines.push(`- **Page URL:** ${validSubmission.pageUrl}`);
  }

  const footer = `\n\n${footerLines.join("\n")}`;
  const quotedBody = formatQuoteBlock(validSubmission.body);
  const maxQuoteLength = Math.max(0, DESCRIPTION_MAX - footer.length);
  const description = `${quotedBody.slice(0, maxQuoteLength)}${footer}`;

  const input: CreateTaskInput = {
    projectId: form.projectId,
    title: validSubmission.title.slice(0, TASK_TITLE_MAX),
    description,
    pendingApproval: true,
    labels: mergeFeedbackLabels(form.defaultLabels),
  };

  if (form.defaultPriority !== undefined) {
    input.priority = form.defaultPriority;
  }

  return parseOrThrow(CreateTaskInputSchema, input, "taskFromFeedbackSubmission");
}
