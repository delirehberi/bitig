/** Webhook YAML files; call every function under the lock. */
import { throwIfAborted, type Webhook } from "@bitig/core";
import type { MarkdownContext, Signal } from "../context";
import { decodeWebhook, encodeWebhook } from "../format/codec";
import { webhookFilePath, webhookIdFromFileName, webhooksDirPath } from "../layout";
import { ensureDir, listProjectIds, readRecords } from "../scan";

export interface WebhookLocation {
  readonly projectId: string;
  readonly filePath: string;
}

/** One project's webhooks, unsorted. */
export function readProjectWebhooks(ctx: MarkdownContext, projectId: string, signal: Signal): Promise<Webhook[]> {
  return readRecords(
    ctx,
    {
      dir: webhooksDirPath(projectId),
      idFromFileName: webhookIdFromFileName,
      filePath: (id) => webhookFilePath(projectId, id),
      decode: (id, text, filePath) => decodeWebhook(projectId, id, text, filePath),
    },
    signal,
  );
}

/** Writes webhooks into `projectId`'s webhooks directory. */
export async function writeWebhooks(
  ctx: MarkdownContext,
  { projectId, webhooks }: { projectId: string; webhooks: readonly Webhook[] },
  signal: Signal,
): Promise<void> {
  if (webhooks.length === 0) return;
  await ensureDir(ctx, webhooksDirPath(projectId), signal);
  for (const webhook of webhooks) {
    throwIfAborted(signal);
    await ctx.fs.writeTextAtomic(webhookFilePath(projectId, webhook.id), encodeWebhook(webhook), { signal });
  }
}

export async function locateWebhook(
  ctx: MarkdownContext,
  webhookId: string,
  signal: Signal,
): Promise<WebhookLocation | null> {
  for (const projectId of await listProjectIds(ctx, signal)) {
    throwIfAborted(signal);
    const filePath = webhookFilePath(projectId, webhookId);
    if (await ctx.fs.fileExists(filePath, { signal })) return { projectId, filePath };
  }
  return null;
}
