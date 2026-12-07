import type { ExtractedFields } from "./values";
import {
  asNonEmptyString,
  extractTextOrAdf,
  normalizeExternalPriority,
  normalizeExternalLabels,
  isRecord,
  resolveJsonPath,
} from "./values";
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
    extractTextOrAdf(payload.description) ?? extractTextOrAdf(payload.body) ?? extractTextOrAdf(payload.details);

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

const PROVIDER_EXTRACTORS: Readonly<
  Record<Webhook["provider"], (payload: Readonly<Record<string, unknown>>) => ExtractedFields>
> = {
  sentry: extractSentryFields,
  jira: extractJiraFields,
  github: extractGithubFields,
  generic: extractGenericFields,
};

function payloadError(path: string[], message: string): ValidationError {
  return new ValidationError("webhookPayload", [{ code: "custom", path, message }]);
}

/** Reads one custom dot-path mapping, when the webhook defines it. */
function mappedField<T>(
  payload: Readonly<Record<string, unknown>>,
  path: string | undefined,
  normalize: (value: unknown) => T,
): T | undefined {
  return path === undefined ? undefined : normalize(resolveJsonPath(payload, path));
}

/** Custom mappings win over the provider's extractor field by field. */
function mappedFields(webhook: Webhook, payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const provided = PROVIDER_EXTRACTORS[webhook.provider](payload);
  const { mapping } = webhook;
  const labels = mappedField(payload, mapping?.labels, normalizeExternalLabels);
  return {
    title: mappedField(payload, mapping?.title, asNonEmptyString) ?? provided.title,
    description: mappedField(payload, mapping?.description, extractTextOrAdf) ?? provided.description,
    priority: mappedField(payload, mapping?.priority, normalizeExternalPriority) ?? provided.priority,
    labels: labels !== undefined && labels.length > 0 ? labels : provided.labels,
  };
}

/** Appends Sentry identity lines, reserving space for them even when the description is at the limit. */
function describeWithReferences(rawDescription: string, references: readonly string[]): string {
  if (references.length === 0) return rawDescription.slice(0, DESCRIPTION_MAX);
  const content = rawDescription
    .split("\n")
    .filter((line) => !references.includes(line))
    .join("\n")
    .trimEnd();
  const suffix = `\n\n${references.join("\n")}`;
  return `${content.slice(0, Math.max(0, DESCRIPTION_MAX - suffix.length))}${suffix}`;
}

/** Optional task fields a payload may carry directly; the schema validates them afterwards. */
function payloadTaskFields(
  payload: Readonly<Record<string, unknown>>,
): Pick<CreateTaskInput, "dueDate" | "needsHuman" | "checklist"> {
  const { dueDate, needsHuman, checklist } = payload;
  return {
    ...(typeof dueDate === "string" ? { dueDate } : {}),
    ...(typeof needsHuman === "string" && needsHuman.trim().length > 0 ? { needsHuman } : {}),
    ...(Array.isArray(checklist) ? { checklist: checklist as NonNullable<CreateTaskInput["checklist"]> } : {}),
  };
}

/**
 * Extracts a validated `CreateTaskInput` from an incoming webhook JSON payload,
 * applying custom dot-path mappings first, then the provider's extractor, and
 * finally the webhook's default priority and labels.
 */
export function extractTaskFromWebhookPayload(webhook: Webhook, payload: unknown): CreateTaskInput {
  if (!isRecord(payload)) {
    throw payloadError([], "Webhook payload must be a JSON object");
  }
  const fields = mappedFields(webhook, payload);
  const title = fields.title ?? extractGenericFields(payload).title;
  if (title === undefined) {
    throw payloadError(["title"], "Could not extract a task title from the webhook payload");
  }
  const priority = fields.priority ?? webhook.defaultPriority;
  const labels = mergeUniqueLabels(webhook.defaultLabels, fields.labels);

  // Tasks from outside systems wait for a person to approve them, like tasks agents create over MCP.
  const input: CreateTaskInput = {
    projectId: webhook.projectId,
    title: title.slice(0, TASK_TITLE_MAX),
    description: describeWithReferences(fields.description ?? "", sentryTaskReferences(webhook, payload)),
    pendingApproval: true,
    ...(priority !== undefined ? { priority } : {}),
    ...(labels !== undefined ? { labels } : {}),
    ...payloadTaskFields(payload),
  };

  return parseOrThrow(CreateTaskInputSchema, input, "extractTaskFromWebhookPayload");
}
