import type { RuntimeDeps } from "../../runtime/ids";
import { WEBHOOK_TOKEN_PREFIX } from "../constants";
import type { WebhookMapping, CreateWebhookInput, Webhook, UpdateWebhookInput } from "../types";
import { parseOrThrow } from "../errors";
import { CreateWebhookInputSchema, WebhookSchema, UpdateWebhookInputSchema } from "../schemas";
import { toTimestamp } from "../../runtime/ids";
import { nextUpdatedAt, resolveClearable, resolveEnabledFlag } from "./common";

function generateWebhookToken(deps: RuntimeDeps): string {
  const partA = deps.generateId().replaceAll("-", "");
  const partB = deps.generateId().replaceAll("-", "");
  return `${WEBHOOK_TOKEN_PREFIX}${partA}${partB}`;
}

function normalizeWebhookMapping(mapping: WebhookMapping | undefined): WebhookMapping | undefined {
  if (mapping === undefined) return undefined;
  const cleaned: WebhookMapping = {};
  if (mapping.title !== undefined) cleaned.title = mapping.title;
  if (mapping.description !== undefined) cleaned.description = mapping.description;
  if (mapping.priority !== undefined) cleaned.priority = mapping.priority;
  if (mapping.labels !== undefined) cleaned.labels = mapping.labels;
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function normalizeWebhookLabels(labels: readonly string[] | undefined): string[] | undefined {
  if (labels === undefined || labels.length === 0) return undefined;
  return [...labels];
}

export function buildWebhook(input: CreateWebhookInput, deps: RuntimeDeps): Webhook {
  const parsed = parseOrThrow(CreateWebhookInputSchema, input, "createWebhook");
  const now = toTimestamp(deps.clock());
  const id = deps.generateId();
  const token = generateWebhookToken(deps);
  const mapping = normalizeWebhookMapping(parsed.mapping);
  const defaultLabels = normalizeWebhookLabels(parsed.defaultLabels);

  const webhook: Webhook = {
    id,
    projectId: parsed.projectId,
    name: parsed.name,
    provider: parsed.provider,
    token,
    enabled: parsed.enabled,
    triggerCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  assignWebhookDefaults(webhook, {
    mapping,
    defaultPriority: parsed.defaultPriority,
    defaultLabels,
    skipPendingFeedback: parsed.skipPendingFeedback,
  });
  return parseOrThrow(WebhookSchema, webhook, "createWebhook result");
}

export function applyWebhookPatch(webhook: Webhook, patch: UpdateWebhookInput, deps: RuntimeDeps): Webhook {
  const parsed = parseOrThrow(UpdateWebhookInputSchema, patch, "updateWebhook");
  const updatedAt = nextUpdatedAt(webhook.updatedAt, deps.clock());
  const mapping = normalizeWebhookMapping(resolveClearable(webhook.mapping, parsed.mapping));
  const defaultPriority = resolveClearable(webhook.defaultPriority, parsed.defaultPriority);
  const defaultLabels = normalizeWebhookLabels(resolveClearable(webhook.defaultLabels, parsed.defaultLabels));
  const skipPendingFeedback = resolveEnabledFlag(webhook.skipPendingFeedback, parsed.skipPendingFeedback);

  const next: Webhook = {
    id: webhook.id,
    projectId: parsed.projectId ?? webhook.projectId,
    name: parsed.name ?? webhook.name,
    provider: parsed.provider ?? webhook.provider,
    token: parsed.regenerateToken === true ? generateWebhookToken(deps) : webhook.token,
    enabled: parsed.enabled ?? webhook.enabled,
    triggerCount: webhook.triggerCount,
    createdAt: webhook.createdAt,
    updatedAt,
  };
  assignWebhookDefaults(next, { mapping, defaultPriority, defaultLabels, skipPendingFeedback });
  if (webhook.lastTriggeredAt !== undefined) next.lastTriggeredAt = webhook.lastTriggeredAt;
  return parseOrThrow(WebhookSchema, next, "updateWebhook result");
}

function assignWebhookDefaults(
  webhook: Webhook,
  defaults: {
    mapping: WebhookMapping | undefined;
    defaultPriority: Webhook["defaultPriority"];
    defaultLabels: string[] | undefined;
    skipPendingFeedback: boolean | undefined;
  },
): void {
  if (defaults.mapping !== undefined) webhook.mapping = defaults.mapping;
  if (defaults.defaultPriority !== undefined) webhook.defaultPriority = defaults.defaultPriority;
  if (defaults.defaultLabels !== undefined) webhook.defaultLabels = defaults.defaultLabels;
  if (defaults.skipPendingFeedback === true) webhook.skipPendingFeedback = true;
}

export function recordWebhookTriggerEntity(webhook: Webhook, now: Date): Webhook {
  const triggeredAt = nextUpdatedAt(webhook.lastTriggeredAt ?? webhook.updatedAt, now);
  const next: Webhook = {
    ...cloneWebhook(webhook),
    triggerCount: webhook.triggerCount + 1,
    lastTriggeredAt: triggeredAt,
    updatedAt: nextUpdatedAt(webhook.updatedAt, now),
  };
  return parseOrThrow(WebhookSchema, next, "recordWebhookTrigger result");
}

export function cloneWebhook(webhook: Webhook): Webhook {
  const copy: Webhook = { ...webhook };
  if (webhook.mapping !== undefined) copy.mapping = { ...webhook.mapping };
  if (webhook.defaultLabels !== undefined) copy.defaultLabels = [...webhook.defaultLabels];
  return copy;
}

/** Webhooks are listed oldest first, with `id` as a stable tiebreaker. */
export function compareWebhooks(a: Webhook, b: Webhook): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
