import type { StorageProvider } from "@bitig/core";
import { applyUserOpts, assertMinRole, type StorageGuardOptions } from "./guard-options";

type AttachmentGuards = Pick<
  StorageProvider,
  "getAttachments" | "getAttachment" | "addAttachment" | "deleteAttachment"
>;

export function attachmentGuards(storage: StorageProvider, guard: StorageGuardOptions): AttachmentGuards {
  const { orgRole } = guard;
  return {
    getAttachments: (taskId, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getAttachments(taskId, opts);
    },
    getAttachment: (id, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getAttachment(id, opts);
    },
    addAttachment: (input, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.addAttachment(input, applyUserOpts(opts, guard));
    },
    deleteAttachment: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.deleteAttachment(id, applyUserOpts(opts, guard));
    },
  };
}

type WebhookGuards = Pick<
  StorageProvider,
  | "getWebhooks"
  | "getWebhook"
  | "getWebhookByToken"
  | "createWebhook"
  | "updateWebhook"
  | "deleteWebhook"
  | "recordWebhookTrigger"
>;

export function webhookGuards(storage: StorageProvider, guard: StorageGuardOptions): WebhookGuards {
  const { orgRole } = guard;
  return {
    getWebhooks: (filter, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getWebhooks(filter, opts);
    },
    getWebhook: (id, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getWebhook(id, opts);
    },
    getWebhookByToken: (token, opts) => storage.getWebhookByToken(token, opts),
    createWebhook: (input, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.createWebhook(input, applyUserOpts(opts, guard));
    },
    updateWebhook: (id, patch, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.updateWebhook(id, patch, applyUserOpts(opts, guard));
    },
    deleteWebhook: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.deleteWebhook(id, applyUserOpts(opts, guard));
    },
    recordWebhookTrigger: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.recordWebhookTrigger(id, applyUserOpts(opts, guard));
    },
  };
}
