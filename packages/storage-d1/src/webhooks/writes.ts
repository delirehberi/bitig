import { and, eq, inArray } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  applyWebhookPatch,
  buildWebhook,
  cloneWebhook,
  parseOrThrow,
  recordWebhookTriggerEntity,
  throwIfAborted,
  type CreateWebhookInput,
  type OperationOptions,
  type UpdateWebhookInput,
  type Webhook,
} from "@bitig/core";
import { orgProjectIds, type D1Context } from "../context";
import { findProjectRow } from "../projects/repository";
import { webhooks } from "../schema";
import { findWebhookRow } from "./queries";
import { recordToWebhook, webhookToRecord } from "./records";

export async function createWebhook(
  ctx: D1Context,
  input: CreateWebhookInput,
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const webhook = buildWebhook(input, ctx.deps);
  const projectRow = await findProjectRow(ctx, webhook.projectId);
  throwIfAborted(opts?.signal);
  if (!projectRow) throw new NotFoundError("project", webhook.projectId);

  await ctx.db.insert(webhooks).values(webhookToRecord(webhook));
  throwIfAborted(opts?.signal);
  return cloneWebhook(webhook);
}

async function requireWebhook(ctx: D1Context, webhookId: string, opts?: OperationOptions): Promise<Webhook> {
  const row = await findWebhookRow(ctx, eq(webhooks.id, webhookId));
  throwIfAborted(opts?.signal);
  if (!row) throw new NotFoundError("webhook", webhookId);
  return recordToWebhook(row);
}

async function replaceWebhook(ctx: D1Context, webhook: Webhook, opts?: OperationOptions): Promise<Webhook> {
  await ctx.db.update(webhooks).set(webhookToRecord(webhook)).where(eq(webhooks.id, webhook.id));
  throwIfAborted(opts?.signal);
  return cloneWebhook(webhook);
}

export async function updateWebhook(
  ctx: D1Context,
  { id, patch }: { id: string; patch: UpdateWebhookInput },
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateWebhook");
  const existing = await requireWebhook(ctx, validId, opts);
  const next = applyWebhookPatch(existing, patch, ctx.deps);
  if (next.projectId !== existing.projectId) {
    const targetProject = await findProjectRow(ctx, next.projectId);
    throwIfAborted(opts?.signal);
    if (!targetProject) throw new NotFoundError("project", next.projectId);
  }
  return replaceWebhook(ctx, next, opts);
}

export async function deleteWebhook(ctx: D1Context, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteWebhook");
  const deleted = await ctx.db
    .delete(webhooks)
    .where(and(eq(webhooks.id, validId), inArray(webhooks.projectId, orgProjectIds(ctx))))
    .returning({ id: webhooks.id });
  throwIfAborted(opts?.signal);
  if (deleted.length === 0) throw new NotFoundError("webhook", validId);
}

export async function recordWebhookTrigger(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "recordWebhookTrigger");
  const existing = await requireWebhook(ctx, validId, opts);
  return replaceWebhook(ctx, recordWebhookTriggerEntity(existing, ctx.deps.clock()), opts);
}
