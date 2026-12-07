import type { RealtimeEvent, StorageProvider, Task } from "@bitig/core";

/** `previous` is the task before an update, so the receiver can tell what changed. */
type Notify = (event: RealtimeEvent, previous?: Task) => Promise<void>;

type ProjectMethods = Pick<
  StorageProvider,
  "getProjects" | "getProject" | "createProject" | "updateProject" | "deleteProject"
>;

function projectMethods(storage: StorageProvider, notify: Notify): ProjectMethods {
  return {
    getProjects: (opts) => storage.getProjects(opts),
    getProject: (id, opts) => storage.getProject(id, opts),
    createProject: async (input, opts) => {
      const project = await storage.createProject(input, opts);
      await notify({ type: "project.created", project });
      return project;
    },
    updateProject: async (id, patch, opts) => {
      const project = await storage.updateProject(id, patch, opts);
      await notify({ type: "project.updated", project });
      return project;
    },
    deleteProject: async (id, opts) => {
      await storage.deleteProject(id, opts);
      await notify({ type: "project.deleted", id });
    },
  };
}

type TaskMethods = Pick<
  StorageProvider,
  "getTasks" | "getTask" | "saveTask" | "updateTask" | "deleteTask" | "completeTask"
>;

function taskMethods(storage: StorageProvider, notify: Notify): TaskMethods {
  return {
    getTasks: (filter, opts) => storage.getTasks(filter, opts),
    getTask: (id, opts) => storage.getTask(id, opts),
    saveTask: async (input, opts) => {
      const task = await storage.saveTask(input, opts);
      await notify({ type: "task.created", task });
      return task;
    },
    updateTask: async (id, patch, opts) => {
      const previous = await storage.getTask(id, opts);
      const task = await storage.updateTask(id, patch, opts);
      await notify({ type: "task.updated", task }, previous ?? undefined);
      return task;
    },
    deleteTask: async (id, opts) => {
      await storage.deleteTask(id, opts);
      await notify({ type: "task.deleted", id });
    },
    completeTask: async (id, opts) => {
      const previous = await storage.getTask(id, opts);
      const task = await storage.completeTask(id, opts);
      await notify({ type: "task.updated", task }, previous ?? undefined);
      return task;
    },
  };
}

type DiscussionMethods = Pick<
  StorageProvider,
  "getCheckpoints" | "saveCheckpoint" | "getComments" | "addComment" | "deleteComment"
>;

function discussionMethods(storage: StorageProvider, notify: Notify): DiscussionMethods {
  return {
    getCheckpoints: (taskId, opts) => storage.getCheckpoints(taskId, opts),
    saveCheckpoint: (input, opts) => storage.saveCheckpoint(input, opts),
    getComments: (taskId, opts) => storage.getComments(taskId, opts),
    addComment: async (input, opts) => {
      const comment = await storage.addComment(input, opts);
      await notify({ type: "comment.created", comment });
      return comment;
    },
    deleteComment: async (id, opts) => {
      const comment = await storage.getComment?.(id, opts);
      await storage.deleteComment(id, opts);
      await notify({
        type: "comment.deleted",
        id,
        ...(comment !== null && comment !== undefined ? { taskId: comment.taskId } : {}),
      });
    },
  };
}

type AttachmentMethods = Pick<
  StorageProvider,
  "getAttachments" | "getAttachment" | "addAttachment" | "deleteAttachment"
>;

function attachmentMethods(storage: StorageProvider, notify: Notify): AttachmentMethods {
  return {
    getAttachments: (taskId, opts) => storage.getAttachments(taskId, opts),
    getAttachment: (id, opts) => storage.getAttachment(id, opts),
    addAttachment: async (input, opts) => {
      const attachment = await storage.addAttachment(input, opts);
      await notify({ type: "attachment.created", attachment });
      return attachment;
    },
    deleteAttachment: async (id, opts) => {
      const existing = await storage.getAttachment(id, opts);
      await storage.deleteAttachment(id, opts);
      await notify({
        type: "attachment.deleted",
        id,
        ...(existing !== null ? { taskId: existing.taskId } : {}),
      });
    },
  };
}

type WebhookMethods = Pick<
  StorageProvider,
  | "getWebhooks"
  | "getWebhook"
  | "getWebhookByToken"
  | "createWebhook"
  | "updateWebhook"
  | "deleteWebhook"
  | "recordWebhookTrigger"
>;

function webhookMethods(storage: StorageProvider, notify: Notify): WebhookMethods {
  return {
    getWebhooks: (filter, opts) => storage.getWebhooks(filter, opts),
    getWebhook: (id, opts) => storage.getWebhook(id, opts),
    getWebhookByToken: (token, opts) => storage.getWebhookByToken(token, opts),
    createWebhook: async (input, opts) => {
      const webhook = await storage.createWebhook(input, opts);
      await notify({ type: "webhook.created", webhook });
      return webhook;
    },
    updateWebhook: async (id, patch, opts) => {
      const webhook = await storage.updateWebhook(id, patch, opts);
      await notify({ type: "webhook.updated", webhook });
      return webhook;
    },
    deleteWebhook: async (id, opts) => {
      await storage.deleteWebhook(id, opts);
      await notify({ type: "webhook.deleted", id });
    },
    recordWebhookTrigger: async (id, opts) => {
      const webhook = await storage.recordWebhookTrigger(id, opts);
      await notify({ type: "webhook.updated", webhook });
      return webhook;
    },
  };
}

type TransferMethods = Pick<StorageProvider, "exportProject" | "importProject" | "exportAll" | "importBackup">;

function transferMethods(storage: StorageProvider, notify: Notify): TransferMethods {
  return {
    exportProject: (id, opts) => storage.exportProject(id, opts),
    importProject: async (bundle, opts) => {
      const project = await storage.importProject(bundle, opts);
      await notify({ type: "sync" });
      return project;
    },
    exportAll: (opts) => storage.exportAll(opts),
    importBackup: async (backup, opts) => {
      await storage.importBackup(backup, opts);
      await notify({ type: "sync" });
    },
  };
}

/**
 * Wraps a `StorageProvider` so that every successful mutation broadcasts a
 * `RealtimeEvent` through `notify`. Both `/api/*` and `/mcp` share the request's
 * storage instance, so every mutation path is covered.
 */
export function withRealtimeBroadcast(storage: StorageProvider, notify: Notify): StorageProvider {
  return {
    ...projectMethods(storage, notify),
    ...taskMethods(storage, notify),
    ...discussionMethods(storage, notify),
    ...attachmentMethods(storage, notify),
    ...webhookMethods(storage, notify),
    ...transferMethods(storage, notify),
  };
}
