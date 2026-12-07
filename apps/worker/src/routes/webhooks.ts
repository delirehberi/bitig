import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  CreateWebhookInputSchema,
  UpdateWebhookInputSchema,
  WebhookTokenSchema,
  classifyWebhookPayload,
  extractTaskFromWebhookPayload,
  resolveSentryTasks,
  shouldSkipWebhookForTask,
  withTaskCodes,
  type StorageProvider,
  type Webhook,
} from "@bitig/core";
import { D1Storage } from "@bitig/storage-d1";
import type { AppEnv } from "../index";
import { recordAuthFailure } from "../rate-limit";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../realtime";

const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

export const webhooksApiRouter = new Hono<AppEnv>()
  .get("/", async (c) => {
    const storage = c.get("storage");
    const token = c.req.query("token");
    if (token !== undefined) {
      const matched = await storage.getWebhookByToken(token);
      return c.json(matched === null ? [] : [matched]);
    }
    const projectId = c.req.query("projectId");
    const filter = projectId ? { projectId } : undefined;
    const webhooks = await storage.getWebhooks(filter);
    return c.json(webhooks);
  })
  .post(
    "/",
    zValidator("json", CreateWebhookInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const storage = c.get("storage");
      const input = c.req.valid("json");
      const webhook = await storage.createWebhook(input);
      return c.json(webhook, HTTP_CREATED);
    },
  )
  .get("/:id", async (c) => {
    const storage = c.get("storage");
    const webhook = await storage.getWebhook(c.req.param("id"));
    if (!webhook) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    return c.json(webhook);
  })
  .patch(
    "/:id",
    zValidator("json", UpdateWebhookInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const storage = c.get("storage");
      const updated = await storage.updateWebhook(c.req.param("id"), c.req.valid("json"));
      return c.json(updated);
    },
  )
  .delete("/:id", async (c) => {
    const storage = c.get("storage");
    await storage.deleteWebhook(c.req.param("id"));
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/trigger", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    let taskId: string | undefined;
    try {
      const body: unknown = await c.req.json();
      if (
        typeof body === "object" &&
        body !== null &&
        "taskId" in body &&
        typeof (body as { taskId?: unknown }).taskId === "string"
      ) {
        taskId = (body as { taskId: string }).taskId;
      }
    } catch {
      // Optional JSON body on /:id/trigger
    }
    if (taskId !== undefined) {
      const [webhook, task] = await Promise.all([
        storage.getWebhook(id),
        storage.getTask(taskId),
      ]);
      if (!webhook) {
        return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
      }
      if (task && shouldSkipWebhookForTask(webhook, task)) {
        return c.json(webhook);
      }
    }
    const updated = await storage.recordWebhookTrigger(id);
    return c.json(updated);
  });

async function unknownToken(c: Context<AppEnv>) {
  await recordAuthFailure(c);
  return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
}

/** The storage of the organisation owning the token, or `null` when no webhook has it. */
async function storageForToken(c: Context<AppEnv>, token: string) {
  if (c.get("customStorageFactory")) return c.get("storage");
  const lookup = new D1Storage({ db: c.env.DB, bucket: c.env.ATTACHMENTS });
  const orgId = await lookup.findWebhookOrgId(token);
  if (!orgId) return null;
  return withRealtimeBroadcast(
    new D1Storage({ db: c.env.DB, bucket: c.env.ATTACHMENTS, orgId }),
    (event) => publishRealtimeEvent(c.env, event, orgId),
  );
}

async function handlePayload(
  c: Context<AppEnv>,
  { storage, webhook, payload }: { storage: StorageProvider; webhook: Webhook; payload: unknown },
) {
  const action = classifyWebhookPayload(webhook, payload);
  if (action === "ignore") return c.json({ status: "ignored" });
  if (action === "resolve") {
    const result = await resolveSentryTasks(storage, webhook, payload, { signal: c.req.raw.signal });
    return c.json(result);
  }

  const taskInput = extractTaskFromWebhookPayload(webhook, payload);
  if (shouldSkipWebhookForTask(webhook, taskInput)) {
    return c.json({ status: "ignored", reason: "pending_feedback_skipped" });
  }
  const task = await storage.saveTask(taskInput);
  await storage.recordWebhookTrigger(webhook.id);
  const project = await storage.getProject(task.projectId);
  const taskWithCode = withTaskCodes([task], project === null ? [] : [project])[0] ?? task;

  return c.json(taskWithCode, HTTP_CREATED);
}

export const webhookReceiverRouter = new Hono<AppEnv>().post("/:token", async (c) => {
  const parsedToken = WebhookTokenSchema.safeParse(c.req.param("token"));
  if (!parsedToken.success) return unknownToken(c);

  const storage = await storageForToken(c, parsedToken.data);
  const webhook = await storage?.getWebhookByToken(parsedToken.data);
  if (!storage || !webhook) return unknownToken(c);

  if (!webhook.enabled) {
    return c.json(
      { error: "webhook_disabled", message: "Webhook is currently disabled" },
      HTTP_FORBIDDEN,
    );
  }

  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return c.json(
      { error: "validation_error", message: "Request body must be valid JSON" },
      HTTP_BAD_REQUEST,
    );
  }

  return handlePayload(c, { storage, webhook, payload });
});
