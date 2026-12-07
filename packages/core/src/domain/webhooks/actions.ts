import { isRecord, recordValue } from "./values";
import type { Webhook } from "../types";
import { ValidationError } from "../errors";

const SENTRY_CREATE_ACTIONS: ReadonlySet<string> = new Set(["created", "regressed", "triggered"]);

const SENTRY_ISSUE_LINK_PREFIX = "- **Sentry Issue:** ";

const SENTRY_REFERENCE_PREFIX = "- **Sentry Reference:** ";

export type WebhookAction = "create" | "resolve" | "ignore";

function sentryIssue(payload: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | undefined {
  return recordValue(recordValue(payload.data)?.issue) ?? recordValue(payload.issue);
}

function sentryAction(action: unknown): string | undefined {
  if (action === undefined) return undefined;
  if (typeof action !== "string" || action.trim().length === 0) {
    throw new ValidationError("webhookPayload", [
      { code: "custom", path: ["action"], message: "Sentry action must be a non-empty string" },
    ]);
  }
  return action;
}

function isSentryId(value: unknown): value is string | number {
  if (typeof value === "string") return /^\d+$/.test(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Classify before extracting a title: lifecycle notifications need not contain one. */
export function classifyWebhookPayload(webhook: Webhook, payload: unknown): WebhookAction {
  if (!isRecord(payload)) {
    throw new ValidationError("webhookPayload", [
      { code: "custom", path: [], message: "Webhook payload must be a JSON object" },
    ]);
  }
  if (webhook.provider !== "sentry") return "create";
  const action = sentryAction(payload.action);
  const status = sentryIssue(payload)?.status ?? payload.status;
  if (action === "resolved" || status === "resolved") return "resolve";
  if (status === "ignored") return "ignore";
  if (action === undefined) return "create";
  return SENTRY_CREATE_ACTIONS.has(action) ? "create" : "ignore";
}

/** Exact metadata lines, scoped by webhook for IDs; URLs also support previously created tasks. */
export function sentryTaskReferences(webhook: Webhook, payload: unknown): string[] {
  if (webhook.provider !== "sentry" || !isRecord(payload)) return [];
  const issue = sentryIssue(payload);
  const references: string[] = [];
  const id = issue?.id;
  if (isSentryId(id)) {
    references.push(`${SENTRY_REFERENCE_PREFIX}${webhook.id}/${String(id)}`);
  }
  const link = issue?.permalink ?? payload.url;
  if (typeof link === "string" && /^https?:\/\/[^\s]+$/.test(link)) {
    references.push(`${SENTRY_ISSUE_LINK_PREFIX}${link}`);
  }
  return references;
}
