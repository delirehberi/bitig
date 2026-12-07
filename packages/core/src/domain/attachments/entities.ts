import { ValidationError, parseOrThrow } from "../errors";
import type { CreateAttachmentInput, AttachmentContent, Attachment } from "../types";
import type { RuntimeDeps } from "../../runtime/ids";
import { CreateAttachmentInputSchema, TaskActorSchema, AttachmentSchema } from "../schemas";
import { encodeUtf8 } from "./utf8";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TASK_MAX_COUNT, ATTACHMENT_TASK_MAX_BYTES } from "../constants";
import { normalizeAttachmentMimeType } from "./mime";
import { toTimestamp } from "../../runtime/ids";

export function customValidationError(
  context: string,
  path: readonly PropertyKey[],
  message: string,
  input?: unknown,
): ValidationError {
  return new ValidationError(context, [{ code: "custom", path: [...path], message, input }]);
}

/** Validates input, normalizes MIME type and bytes, and constructs a full `AttachmentContent`. */
export function buildAttachment(
  input: CreateAttachmentInput,
  deps: RuntimeDeps,
  actor?: string,
): AttachmentContent {
  const parsed = parseOrThrow(CreateAttachmentInputSchema, input, "addAttachment");
  const validActor =
    actor === undefined ? undefined : parseOrThrow(TaskActorSchema, actor, "addAttachment actor");
  const bytes =
    typeof parsed.data === "string" ? encodeUtf8(parsed.data) : new Uint8Array(parsed.data);
  if (bytes.byteLength === 0) {
    throw customValidationError("addAttachment", ["data"], "Attachment must not be empty");
  }
  if (bytes.byteLength > ATTACHMENT_MAX_BYTES) {
    throw customValidationError(
      "addAttachment",
      ["data"],
      `Attachment exceeds maximum size of ${String(ATTACHMENT_MAX_BYTES)} bytes`,
      bytes.byteLength,
    );
  }
  const mimeType = normalizeAttachmentMimeType(parsed.mimeType, parsed.name, "addAttachment");
  const metadata: Attachment = {
    id: deps.generateId(),
    taskId: parsed.taskId,
    name: parsed.name,
    mimeType,
    size: bytes.byteLength,
    createdAt: toTimestamp(deps.clock()),
    ...(validActor !== undefined ? { createdBy: validActor } : {}),
  };
  const validated = parseOrThrow(AttachmentSchema, metadata, "addAttachment result");
  return { ...validated, data: bytes };
}

/** Enforces per-task attachment count and cumulative byte limits before storing a new attachment. */
export function assertTaskAttachmentQuota(
  existing: Iterable<Pick<Attachment, "size">>,
  incomingSize: number,
  context = "addAttachment",
): void {
  let count = 0;
  let totalBytes = 0;
  for (const item of existing) {
    count++;
    totalBytes += item.size;
  }
  if (count >= ATTACHMENT_TASK_MAX_COUNT) {
    throw customValidationError(
      context,
      ["taskId"],
      `Task cannot have more than ${String(ATTACHMENT_TASK_MAX_COUNT)} attachments`,
      count,
    );
  }
  if (totalBytes + incomingSize > ATTACHMENT_TASK_MAX_BYTES) {
    throw customValidationError(
      context,
      ["data"],
      `Task attachments cannot exceed ${String(ATTACHMENT_TASK_MAX_BYTES)} bytes in total`,
      totalBytes + incomingSize,
    );
  }
}

export function stripAttachmentData(attachment: AttachmentContent): Attachment {
  return {
    id: attachment.id,
    taskId: attachment.taskId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    createdAt: attachment.createdAt,
    ...(attachment.createdBy !== undefined ? { createdBy: attachment.createdBy } : {}),
  };
}

export function cloneAttachment(attachment: Attachment): Attachment {
  return { ...attachment };
}

export function cloneAttachmentContent(attachment: AttachmentContent): AttachmentContent {
  return {
    ...attachment,
    data: new Uint8Array(attachment.data),
  };
}

/** Attachments are listed oldest first, with `id` as a stable tiebreaker. */
export function compareAttachments(a: Attachment, b: Attachment): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
