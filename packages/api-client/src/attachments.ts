import {
  AttachmentSchema,
  CreateAttachmentInputSchema,
  IdSchema,
  StorageError,
  decodeBase64,
  encodeBase64,
  encodeUtf8,
  parseOrThrow,
  throwIfAborted,
  type Attachment,
  type AttachmentContent,
  type CreateAttachmentInput,
  type OperationOptions,
} from "@bitig/core";
import {
  CREATED_STATUSES,
  HTTP_NOT_FOUND,
  assertResponse,
  jsonBody,
  parseJsonResponse,
  type ApiClient,
} from "./http";

const attachmentPath = (id: string): string => `/api/attachments/${encodeURIComponent(id)}`;

export async function getAttachments(
  client: ApiClient,
  taskId: string,
  opts?: OperationOptions,
): Promise<Attachment[]> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, taskId, "getAttachments taskId");
  const path = `/api/tasks/${encodeURIComponent(validId)}/attachments`;
  const res = await client.request(path, { method: "GET" }, opts);
  await assertResponse(res, { failure: `Failed to get attachments of task ${taskId}` });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(AttachmentSchema.array(), data, "getAttachments response");
}

function contentFromHeader(metaHeader: string, data: Uint8Array): AttachmentContent {
  let parsedMeta: unknown;
  try {
    parsedMeta = JSON.parse(decodeURIComponent(metaHeader));
  } catch (error) {
    throw new StorageError("corrupt", "Failed to parse X-Bitig-Attachment header", { cause: error });
  }
  const meta = parseOrThrow(AttachmentSchema, parsedMeta, "getAttachment metadata");
  return { ...meta, data };
}

async function contentFromJson(body: Uint8Array<ArrayBuffer>): Promise<AttachmentContent> {
  const json = await new Response(body).json().catch(() => null) as { data?: string } & Record<string, unknown> | null;
  if (json && typeof json.data === "string") {
    const { data: base64Data, ...rest } = json;
    const meta = parseOrThrow(AttachmentSchema, rest, "getAttachment response");
    return { ...meta, data: decodeBase64(base64Data, "getAttachment") };
  }
  throw new StorageError("corrupt", "Missing attachment metadata in API response");
}

export async function getAttachment(
  client: ApiClient,
  id: string,
  opts?: OperationOptions,
): Promise<AttachmentContent | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getAttachment id");
  const res = await client.request(attachmentPath(validId), { method: "GET" }, opts);
  if (res.status === HTTP_NOT_FOUND) return null;
  await assertResponse(res, { failure: `Failed to get attachment ${id}` });

  const metaHeader = res.headers.get("X-Bitig-Attachment");
  const rawBuffer = await res.arrayBuffer();
  throwIfAborted(opts?.signal);
  const data = new Uint8Array(rawBuffer);
  return metaHeader ? contentFromHeader(metaHeader, data) : contentFromJson(data);
}

export async function addAttachment(
  client: ApiClient,
  input: CreateAttachmentInput,
  opts?: OperationOptions,
): Promise<Attachment> {
  throwIfAborted(opts?.signal);
  const parsed = parseOrThrow(CreateAttachmentInputSchema, input, "addAttachment");
  const bytes = typeof parsed.data === "string" ? encodeUtf8(parsed.data) : new Uint8Array(parsed.data);
  const body = {
    name: parsed.name,
    ...(parsed.mimeType !== undefined ? { mimeType: parsed.mimeType } : {}),
    data: encodeBase64(bytes),
  };
  const path = `/api/tasks/${encodeURIComponent(parsed.taskId)}/attachments`;
  const res = await client.request(path, jsonBody("POST", body), opts);
  await assertResponse(res, {
    failure: "Failed to add attachment",
    notFound: ["task", parsed.taskId],
    invalid: "addAttachment",
    status: CREATED_STATUSES,
  });
  const data = await parseJsonResponse<unknown>(res);
  return parseOrThrow(AttachmentSchema, data, "addAttachment response");
}

export async function deleteAttachment(client: ApiClient, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteAttachment id");
  const res = await client.request(attachmentPath(validId), { method: "DELETE" }, opts);
  await assertResponse(res, { failure: `Failed to delete attachment ${id}`, notFound: ["attachment", id] });
}
