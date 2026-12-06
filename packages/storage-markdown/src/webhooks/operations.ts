import {
  IdSchema,
  NotFoundError,
  WebhookFilterSchema,
  WebhookTokenSchema,
  applyWebhookPatch,
  buildWebhook,
  cloneWebhook,
  compareWebhooks,
  parseOrThrow,
  recordWebhookTriggerEntity,
  throwIfAborted,
  type CreateWebhookInput,
  type OperationOptions,
  type UpdateWebhookInput,
  type Webhook,
  type WebhookFilter,
} from "@bitig/core";
import { locked, type MarkdownContext, type Signal } from "../context";
import { decodeWebhook, encodeWebhook } from "../format/codec";
import { listProjectIds } from "../scan";
import { assertProjectExists } from "../tasks/write";
import { locateWebhook, readProjectWebhooks, writeWebhooks, type WebhookLocation } from "./files";

export async function getWebhooks(
  ctx: MarkdownContext,
  filter?: WebhookFilter,
  opts?: OperationOptions,
): Promise<Webhook[]> {
  throwIfAborted(opts?.signal);
  const parsedFilter = filter === undefined ? undefined : parseOrThrow(WebhookFilterSchema, filter, "getWebhooks");

  return locked(ctx, opts?.signal, async () => {
    const projectIds =
      parsedFilter?.projectId !== undefined ? [parsedFilter.projectId] : await listProjectIds(ctx, opts?.signal);
    const webhooks: Webhook[] = [];
    for (const projectId of projectIds) {
      throwIfAborted(opts?.signal);
      webhooks.push(...(await readProjectWebhooks(ctx, projectId, opts?.signal)));
    }
    webhooks.sort(compareWebhooks);
    return webhooks.map(cloneWebhook);
  });
}

export async function getWebhook(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getWebhook");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateWebhook(ctx, validId, opts?.signal);
    if (found === null) return null;
    const text = await ctx.fs.readText(found.filePath, { signal: opts?.signal });
    if (text === null) return null;
    return cloneWebhook(decodeWebhook(found.projectId, validId, text, found.filePath));
  });
}

export async function getWebhookByToken(
  ctx: MarkdownContext,
  token: string,
  opts?: OperationOptions,
): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validToken = parseOrThrow(WebhookTokenSchema, token, "getWebhookByToken");

  return locked(ctx, opts?.signal, async () => {
    for (const projectId of await listProjectIds(ctx, opts?.signal)) {
      throwIfAborted(opts?.signal);
      const hooks = await readProjectWebhooks(ctx, projectId, opts?.signal);
      const matched = hooks.find((w) => w.token === validToken);
      if (matched !== undefined) return cloneWebhook(matched);
    }
    return null;
  });
}

export async function createWebhook(
  ctx: MarkdownContext,
  input: CreateWebhookInput,
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  return locked(ctx, opts?.signal, async () => {
    const webhook = buildWebhook(input, ctx.deps);
    await assertProjectExists(ctx, webhook.projectId, opts?.signal);
    await writeWebhooks(ctx, { projectId: webhook.projectId, webhooks: [webhook] }, opts?.signal);
    return cloneWebhook(webhook);
  });
}

async function requireWebhook(
  ctx: MarkdownContext,
  webhookId: string,
  signal: Signal,
): Promise<{ location: WebhookLocation; webhook: Webhook }> {
  const location = await locateWebhook(ctx, webhookId, signal);
  if (location === null) throw new NotFoundError("webhook", webhookId);
  const text = await ctx.fs.readText(location.filePath, { signal });
  if (text === null) throw new NotFoundError("webhook", webhookId);
  return { location, webhook: decodeWebhook(location.projectId, webhookId, text, location.filePath) };
}

export async function updateWebhook(
  ctx: MarkdownContext,
  { id, patch }: { id: string; patch: UpdateWebhookInput },
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateWebhook");
  const signal = opts?.signal;

  return locked(ctx, signal, async () => {
    const { location, webhook } = await requireWebhook(ctx, validId, signal);
    const next = applyWebhookPatch(webhook, patch, ctx.deps);

    if (next.projectId !== webhook.projectId) {
      await assertProjectExists(ctx, next.projectId, signal);
      await writeWebhooks(ctx, { projectId: next.projectId, webhooks: [next] }, signal);
      await ctx.fs.removeFile(location.filePath, { signal });
    } else {
      await ctx.fs.writeTextAtomic(location.filePath, encodeWebhook(next), { signal });
    }
    return cloneWebhook(next);
  });
}

export async function deleteWebhook(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteWebhook");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateWebhook(ctx, validId, opts?.signal);
    if (found === null) throw new NotFoundError("webhook", validId);
    await ctx.fs.removeFile(found.filePath, { signal: opts?.signal });
  });
}

export async function recordWebhookTrigger(
  ctx: MarkdownContext,
  id: string,
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "recordWebhookTrigger");

  return locked(ctx, opts?.signal, async () => {
    const { location, webhook } = await requireWebhook(ctx, validId, opts?.signal);
    const next = recordWebhookTriggerEntity(webhook, ctx.deps.clock());
    await ctx.fs.writeTextAtomic(location.filePath, encodeWebhook(next), { signal: opts?.signal });
    return cloneWebhook(next);
  });
}
