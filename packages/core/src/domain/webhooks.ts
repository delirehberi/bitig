/**
 * Webhook payload extraction and dot-path mapping engine.
 *
 * Converts incoming JSON webhook payloads from built-in providers (`sentry`,
 * `jira`, `github`, `generic`) and/or custom dot-path field mappings into a
 * validated `CreateTaskInput` ready for `storage.saveTask`.
 */
export { classifyWebhookPayload, sentryTaskReferences } from "./webhooks/actions";
export type { WebhookAction } from "./webhooks/actions";
export { resolveJsonPath } from "./webhooks/values";
export { extractTaskFromWebhookPayload } from "./webhooks/extract";
