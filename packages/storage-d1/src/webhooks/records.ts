import type { Webhook } from "@bitig/core";
import type { InsertWebhookRecord, WebhookMappingRecord, WebhookRecord } from "../schema";

function assignMapping(webhook: Webhook, mapping: WebhookMappingRecord): void {
  const { skipPendingFeedback, ...mappingFields } = mapping;
  if (Object.keys(mappingFields).length > 0) {
    webhook.mapping = { ...mappingFields };
  }
  if (skipPendingFeedback === true) {
    webhook.skipPendingFeedback = true;
  }
}

export function recordToWebhook(row: WebhookRecord): Webhook {
  const webhook: Webhook = {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    provider: row.provider,
    token: row.token,
    enabled: row.enabled,
    triggerCount: row.triggerCount,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
  if (row.mapping !== null) {
    assignMapping(webhook, row.mapping);
  }
  if (row.defaultPriority !== null) {
    webhook.defaultPriority = row.defaultPriority;
  }
  if (row.defaultLabels !== null) {
    webhook.defaultLabels = [...row.defaultLabels];
  }
  if (row.lastTriggeredAt !== null) {
    webhook.lastTriggeredAt = new Date(row.lastTriggeredAt).toISOString();
  }
  return webhook;
}

function mappingColumn(webhook: Webhook): WebhookMappingRecord | null {
  const mapping: WebhookMappingRecord = {
    ...(webhook.mapping ? { ...webhook.mapping } : {}),
    ...(webhook.skipPendingFeedback === true ? { skipPendingFeedback: true } : {}),
  };
  return Object.keys(mapping).length > 0 ? mapping : null;
}

export function webhookToRecord(webhook: Webhook): InsertWebhookRecord {
  return {
    id: webhook.id,
    projectId: webhook.projectId,
    name: webhook.name,
    provider: webhook.provider,
    token: webhook.token,
    enabled: webhook.enabled,
    mapping: mappingColumn(webhook),
    defaultPriority: webhook.defaultPriority ?? null,
    defaultLabels: webhook.defaultLabels ? [...webhook.defaultLabels] : null,
    triggerCount: webhook.triggerCount,
    lastTriggeredAt: webhook.lastTriggeredAt !== undefined ? Date.parse(webhook.lastTriggeredAt) : null,
    createdAt: Date.parse(webhook.createdAt),
    updatedAt: Date.parse(webhook.updatedAt),
  };
}
