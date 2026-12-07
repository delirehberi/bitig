import type { ExtractedFields } from "./values";
import { asNonEmptyString, extractTextOrAdf, normalizeExternalPriority, normalizeExternalLabels, isRecord, resolveJsonPath } from "./values";
import { LABEL_MAX, LABELS_MAX_COUNT, TASK_TITLE_MAX, DESCRIPTION_MAX } from "../constants";
import type { Webhook, CreateTaskInput } from "../types";
import { ValidationError, parseOrThrow } from "../errors";
import { extractSentryFields } from "./sentry";
import { extractJiraFields } from "./jira";
import { extractGithubFields } from "./github";
import { sentryTaskReferences } from "./actions";
import { CreateTaskInputSchema } from "../schemas";

function extractGenericFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const title =
    asNonEmptyString(payload.title) ??
    asNonEmptyString(payload.summary) ??
    asNonEmptyString(payload.name) ??
    asNonEmptyString(payload.message);

  const description =
    extractTextOrAdf(payload.description) ??
    extractTextOrAdf(payload.body) ??
    extractTextOrAdf(payload.details);

  return {
    title,
    description,
    priority: normalizeExternalPriority(payload.priority ?? payload.severity ?? payload.level),
    labels: normalizeExternalLabels(payload.labels ?? payload.tags),
  };
}

function mergeUniqueLabels(
  defaults: readonly string[] | undefined,
  extracted: readonly string[] | undefined,
): string[] | undefined {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...(defaults ?? []), ...(extracted ?? [])]) {
    const trimmed = raw.trim().slice(0, LABEL_MAX);
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    merged.push(trimmed);
    if (merged.length >= LABELS_MAX_COUNT) break;
  }
  return merged.length > 0 ? merged : undefined;
}

/**
 * Extracts a validated `CreateTaskInput` from an incoming webhook JSON payload,
 * applying custom dot-path mappings first, then the provider's extractor, and
 * finally the webhook's default priority and labels.
 */
export function extractTaskFromWebhookPayload(webhook: Webhook, payload: unknown): CreateTaskInput {
  if (!isRecord(payload)) {
    throw new ValidationError("webhookPayload", [
      {
        code: "custom",
        path: [],
        message: "Webhook payload must be a JSON object",
      },
    ]);
  }

  let providerFields: ExtractedFields;
  switch (webhook.provider) {
    case "sentry":
      providerFields = extractSentryFields(payload);
      break;
    case "jira":
      providerFields = extractJiraFields(payload);
      break;
    case "github":
      providerFields = extractGithubFields(payload);
      break;
    case "generic":
      providerFields = extractGenericFields(payload);
      break;
  }

  const mappedTitle =
    webhook.mapping?.title !== undefined ? asNonEmptyString(resolveJsonPath(payload, webhook.mapping.title)) : undefined;
  const mappedDescription =
    webhook.mapping?.description !== undefined
      ? extractTextOrAdf(resolveJsonPath(payload, webhook.mapping.description))
      : undefined;
  const mappedPriority =
    webhook.mapping?.priority !== undefined
      ? normalizeExternalPriority(resolveJsonPath(payload, webhook.mapping.priority))
      : undefined;
  const mappedLabels =
    webhook.mapping?.labels !== undefined
      ? normalizeExternalLabels(resolveJsonPath(payload, webhook.mapping.labels))
      : undefined;

  const rawTitle = mappedTitle ?? providerFields.title ?? extractGenericFields(payload).title;
  if (rawTitle === undefined) {
    throw new ValidationError("webhookPayload", [
      {
        code: "custom",
        path: ["title"],
        message: "Could not extract a task title from the webhook payload",
      },
    ]);
  }

  const title = rawTitle.slice(0, TASK_TITLE_MAX);
  const rawDescription = mappedDescription ?? providerFields.description ?? "";
  const references = sentryTaskReferences(webhook, payload);
  const content = rawDescription.split("\n").filter((line) => !references.includes(line)).join("\n").trimEnd();
  const suffix = references.length > 0 ? `\n\n${references.join("\n")}` : "";
  // Reserve space for identity metadata even when a custom description reaches the limit.
  const description = `${(references.length > 0 ? content : rawDescription).slice(0, Math.max(0, DESCRIPTION_MAX - suffix.length))}${suffix}`;
  const priority = mappedPriority ?? providerFields.priority ?? webhook.defaultPriority;
  const labels = mergeUniqueLabels(
    webhook.defaultLabels,
    mappedLabels !== undefined && mappedLabels.length > 0 ? mappedLabels : providerFields.labels,
  );

  // Tasks from outside systems wait for a person to approve them, like tasks agents create over MCP.
  const input: CreateTaskInput = {
    projectId: webhook.projectId,
    title,
    description,
    pendingApproval: true,
  };
  if (priority !== undefined) input.priority = priority;
  if (labels !== undefined) input.labels = labels;
  if (typeof payload.dueDate === "string") input.dueDate = payload.dueDate;
  if (typeof payload.needsHuman === "string" && payload.needsHuman.trim().length > 0) {
    input.needsHuman = payload.needsHuman;
  }
  if (Array.isArray(payload.checklist)) {
    input.checklist = payload.checklist as CreateTaskInput["checklist"];
  }

  return parseOrThrow(CreateTaskInputSchema, input, "extractTaskFromWebhookPayload");
}
