import {
  applyWebhookPatch,
  buildWebhook,
  cloneWebhook,
  compareWebhooks,
  recordWebhookTriggerEntity,
} from "../domain/entities";
import { parseOrThrow } from "../domain/errors";
import { WebhookFilterSchema, WebhookTokenSchema } from "../domain/schemas";
import type { CreateWebhookInput, UpdateWebhookInput, Webhook, WebhookFilter } from "../domain/types";
import type { OperationOptions } from "../storage/provider";
import { MemoryState, parseId, run } from "./state";

export class MemoryWebhooks extends MemoryState {
  getWebhooks(filter?: WebhookFilter, opts?: OperationOptions): Promise<Webhook[]> {
    return run(opts?.signal, () => {
      const { projectId } = parseOrThrow(WebhookFilterSchema, filter ?? {}, "getWebhooks");
      return [...this.webhooks.values()]
        .filter((webhook) => projectId === undefined || webhook.projectId === projectId)
        .sort(compareWebhooks)
        .map(cloneWebhook);
    });
  }

  getWebhook(id: string, opts?: OperationOptions): Promise<Webhook | null> {
    return run(opts?.signal, () => {
      const webhook = this.webhooks.get(parseId(id, "getWebhook"));
      return webhook === undefined ? null : cloneWebhook(webhook);
    });
  }

  getWebhookByToken(token: string, opts?: OperationOptions): Promise<Webhook | null> {
    return run(opts?.signal, () => {
      const validToken = parseOrThrow(WebhookTokenSchema, token, "getWebhookByToken");
      for (const webhook of this.webhooks.values()) {
        if (webhook.token === validToken) return cloneWebhook(webhook);
      }
      return null;
    });
  }

  createWebhook(input: CreateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return run(opts?.signal, () => {
      const webhook = buildWebhook(input, this.deps);
      this.requireProject(webhook.projectId);
      this.webhooks.set(webhook.id, webhook);
      return cloneWebhook(webhook);
    });
  }

  updateWebhook(id: string, patch: UpdateWebhookInput, opts?: OperationOptions): Promise<Webhook> {
    return run(opts?.signal, () => {
      const existing = this.requireWebhook(parseId(id, "updateWebhook"));
      const next = applyWebhookPatch(existing, patch, this.deps);
      if (next.projectId !== existing.projectId) {
        this.requireProject(next.projectId);
      }
      this.webhooks.set(next.id, next);
      return cloneWebhook(next);
    });
  }

  deleteWebhook(id: string, opts?: OperationOptions): Promise<void> {
    return run(opts?.signal, () => {
      const webhook = this.requireWebhook(parseId(id, "deleteWebhook"));
      this.webhooks.delete(webhook.id);
    });
  }

  recordWebhookTrigger(id: string, opts?: OperationOptions): Promise<Webhook> {
    return run(opts?.signal, () => {
      const existing = this.requireWebhook(parseId(id, "recordWebhookTrigger"));
      const next = recordWebhookTriggerEntity(existing, this.deps.clock());
      this.webhooks.set(next.id, next);
      return cloneWebhook(next);
    });
  }
}
