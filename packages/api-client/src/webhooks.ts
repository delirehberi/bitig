import {
  CreateWebhookInputSchema,
  IdSchema,
  UpdateWebhookInputSchema,
  WebhookFilterSchema,
  WebhookSchema,
  WebhookTokenSchema,
  parseOrThrow,
  throwIfAborted,
  type CreateWebhookInput,
  type OperationOptions,
  type UpdateWebhookInput,
  type Webhook,
  type WebhookFilter,
} from "@bitig/core";
import {
  CREATED_STATUSES,
  HTTP_NOT_FOUND,
  assertResponse,
  jsonBody,
  parseJsonResponse,
  type ApiClient,
} from "./http";

const webhookPath = (id: string): string => `/api/webhooks/${encodeURIComponent(id)}`;

export async function getWebhooks(
  client: ApiClient,
  filter?: WebhookFilter,
  opts?: OperationOptions,
): Promise<Webhook[]> {
  throwIfAborted(opts?.signal);
  const validFilter = filter ? parseOrThrow(WebhookFilterSchema, filter, "getWebhooks filter") : undefined;
  const query = validFilter?.projectId ? `?projectId=${encodeURIComponent(validFilter.projectId)}` : "";
  const res = await client.request(`/api/webhooks${query}`, { method: "GET" }, opts);
  await assertResponse(res, { failure: "Failed to get webhooks" });
  return parseJsonResponse<Webhook[]>(res);
}

export async function getWebhook(client: ApiClient, id: string, opts?: OperationOptions): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getWebhook id");
  const res = await client.request(webhookPath(validId), { method: "GET" }, opts);
  if (res.status === HTTP_NOT_FOUND) return null;
  await assertResponse(res, { failure: `Failed to get webhook ${id}` });
  return parseJsonResponse<Webhook>(res);
}

export async function getWebhookByToken(
  client: ApiClient,
  token: string,
  opts?: OperationOptions,
): Promise<Webhook | null> {
  throwIfAborted(opts?.signal);
  const validToken = parseOrThrow(WebhookTokenSchema, token, "getWebhookByToken token");
  const path = `/api/webhooks?token=${encodeURIComponent(validToken)}`;
  const res = await client.request(path, { method: "GET" }, opts);
  await assertResponse(res, { failure: "Failed to get webhook by token" });
  const list = await parseJsonResponse<Webhook[]>(res);
  return list[0] ?? null;
}

async function parseWebhook(res: Response, operation: string): Promise<Webhook> {
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(WebhookSchema, data, `${operation} response`);
}

export async function createWebhook(
  client: ApiClient,
  input: CreateWebhookInput,
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(CreateWebhookInputSchema, input, "createWebhook");
  const res = await client.request("/api/webhooks", jsonBody("POST", validated), opts);
  await assertResponse(res, {
    failure: "Failed to create webhook",
    notFound: ["project", input.projectId],
    invalid: "createWebhook",
    status: CREATED_STATUSES,
  });
  return parseWebhook(res, "createWebhook");
}

export async function updateWebhook(
  client: ApiClient,
  { id, patch }: { id: string; patch: UpdateWebhookInput },
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateWebhook id");
  const validated = parseOrThrow(UpdateWebhookInputSchema, patch, "updateWebhook");
  const res = await client.request(webhookPath(validId), jsonBody("PATCH", validated), opts);
  await assertResponse(res, {
    failure: `Failed to update webhook ${id}`,
    notFound: [patch.projectId ? "project" : "webhook", id],
    invalid: "updateWebhook",
  });
  return parseWebhook(res, "updateWebhook");
}

export async function deleteWebhook(client: ApiClient, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteWebhook id");
  const res = await client.request(webhookPath(validId), { method: "DELETE" }, opts);
  await assertResponse(res, { failure: `Failed to delete webhook ${id}`, notFound: ["webhook", id] });
}

export async function recordWebhookTrigger(
  client: ApiClient,
  id: string,
  opts?: OperationOptions,
): Promise<Webhook> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "recordWebhookTrigger id");
  const res = await client.request(`${webhookPath(validId)}/trigger`, { method: "POST" }, opts);
  await assertResponse(res, { failure: `Failed to record webhook trigger ${id}`, notFound: ["webhook", id] });
  return parseWebhook(res, "recordWebhookTrigger");
}
