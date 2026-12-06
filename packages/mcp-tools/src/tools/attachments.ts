/**
 * Attachment tools: list, read, add and delete task file attachments.
 */
import {
  AttachmentNameSchema,
  IdSchema,
  NotFoundError,
  ValidationError,
  decodeBase64,
  decodeUtf8,
  encodeBase64,
  isTextAttachmentMimeType,
  resolveTaskRef,
  stripAttachmentData,
  type OperationOptions,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolArgs, type ToolContext, type ToolExtra } from "./context";
import { TASK_REF } from "./schemas";

function registerListAttachments({ server, storage }: ToolContext): void {
  server.registerTool(
    "list_attachments",
    {
      description: "List a task's file attachments (metadata only), oldest first",
      annotations: { readOnlyHint: true },
      inputSchema: { taskId: TASK_REF },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        return formatSuccessResult(await storage.getAttachments(taskId, opts));
      }),
  );
}

function registerGetAttachment({ server, storage }: ToolContext): void {
  server.registerTool(
    "get_attachment",
    {
      description:
        "Get a file attachment by ID. Returns decoded UTF-8 text in `content` for Markdown/text files (`.md`, `.txt`, `.json`, `.csv`, `.yaml`, `.xml`) and base64-encoded bytes in `data` plus `downloadUrl` for images and binary files.",
      annotations: { readOnlyHint: true },
      inputSchema: { id: IdSchema },
    },
    (args, extra) =>
      runTool(async () => {
        const attachment = await storage.getAttachment(args.id, { signal: extra.signal });
        if (attachment === null) throw new NotFoundError("attachment", args.id);
        const meta = stripAttachmentData(attachment);
        if (isTextAttachmentMimeType(meta.mimeType)) {
          return formatSuccessResult({ ...meta, content: decodeUtf8(attachment.data) });
        }
        return formatSuccessResult({
          ...meta,
          data: encodeBase64(attachment.data),
          downloadUrl: `/api/attachments/${meta.id}`,
        });
      }),
  );
}

const addAttachmentInput = {
  taskId: TASK_REF,
  name: AttachmentNameSchema.describe("File name with extension, e.g. 'spec.md' or 'screenshot.png'"),
  mimeType: z.string().optional().describe("Optional MIME type (inferred from file extension when omitted)"),
  content: z.string().optional().describe("UTF-8 text content for Markdown or text attachments"),
  data: z.string().optional().describe("Base64-encoded file bytes for binary or image attachments"),
};

function attachmentPayload(args: ToolArgs<typeof addAttachmentInput>): Uint8Array | string {
  if (args.content !== undefined) return args.content;
  if (args.data !== undefined) return decodeBase64(args.data, "add_attachment");
  throw new ValidationError("add_attachment", [
    { code: "custom", path: ["content"], message: "Provide either content (text) or data (base64)", input: undefined },
  ]);
}

async function addAttachment(context: ToolContext, args: ToolArgs<typeof addAttachmentInput>, extra: ToolExtra) {
  const { storage } = context;
  const opts: OperationOptions = { signal: extra.signal, actor: context.actorFor(extra) };
  const taskId = await resolveTaskRef(storage, args.taskId, opts);
  const attachment = await storage.addAttachment(
    {
      taskId,
      name: args.name,
      ...(args.mimeType !== undefined ? { mimeType: args.mimeType } : {}),
      data: attachmentPayload(args),
    },
    opts,
  );
  return formatSuccessResult(attachment);
}

function registerAddAttachment(context: ToolContext): void {
  context.server.registerTool(
    "add_attachment",
    {
      description:
        "Attach a file (Markdown, plain text, JSON, CSV, YAML, XML, PDF, image, or archive) to a task. Pass UTF-8 text in `content` for Markdown/text files, or base64-encoded bytes in `data` for binary files.",
      inputSchema: addAttachmentInput,
    },
    (args, extra) => runTool(() => addAttachment(context, args, extra)),
  );
}

function registerDeleteAttachment({ server, storage }: ToolContext): void {
  server.registerTool(
    "delete_attachment",
    {
      description: "Permanently delete a file attachment by its ID",
      annotations: { destructiveHint: true },
      inputSchema: { id: IdSchema },
    },
    (args, extra) =>
      runTool(async () => {
        await storage.deleteAttachment(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedAttachmentId: args.id });
      }),
  );
}

export function registerAttachmentTools(context: ToolContext): void {
  registerListAttachments(context);
  registerGetAttachment(context);
  registerAddAttachment(context);
  registerDeleteAttachment(context);
}
