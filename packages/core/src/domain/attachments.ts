import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_TASK_MAX_BYTES,
  ATTACHMENT_TASK_MAX_COUNT,
  DEFAULT_ATTACHMENT_MIME_TYPE,
} from "./constants";
import { ValidationError, parseOrThrow } from "./errors";
import { AttachmentSchema, CreateAttachmentInputSchema, TaskActorSchema } from "./schemas";
import type {
  Attachment,
  AttachmentContent,
  AttachmentMimeType,
  CreateAttachmentInput,
} from "./types";
import { toTimestamp, type RuntimeDeps } from "../runtime/ids";
import type { OperationOptions, StorageProvider } from "../storage/provider";

const ALLOWED_MIME_TYPES = new Set<string>(ATTACHMENT_MIME_TYPES);

const MIME_ALIASES: Readonly<Record<string, AttachmentMimeType>> = {
  "text/x-markdown": "text/markdown",
  "application/markdown": "text/markdown",
  "text/x-log": "text/plain",
  "text/yaml": "application/yaml",
  "text/x-yaml": "application/yaml",
  "application/x-yaml": "application/yaml",
  "application/x-gzip": "application/gzip",
  "application/gzip-compressed": "application/gzip",
  "application/x-tgz": "application/gzip",
  "application/x-compressed-tar": "application/gzip",
  "application/x-zip-compressed": "application/zip",
  "image/jpg": "image/jpeg",
};

const EXTENSION_MIME_TYPES: Readonly<Record<string, AttachmentMimeType>> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".json": "application/json",
  ".csv": "text/csv",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};

const TEXT_MIME_TYPES = new Set<string>([
  "text/markdown",
  "text/plain",
  "text/csv",
  "application/json",
  "application/yaml",
]);

const IMAGE_MIME_TYPES = new Set<string>([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}
BASE64_LOOKUP["-".charCodeAt(0)] = 62;
BASE64_LOOKUP["_".charCodeAt(0)] = 63;

/** Pure ES2023 UTF-8 encoder (keeps `@bitig/core` independent of DOM/Node globals). */
export function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

/** Pure ES2023 UTF-8 decoder. */
export function decodeUtf8(bytes: Uint8Array): string {
  const codePoints: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++] ?? 0;
    if ((b0 & 0x80) === 0) {
      codePoints.push(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = (bytes[i++] ?? 0) & 0x3f;
      codePoints.push(((b0 & 0x1f) << 6) | b1);
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = (bytes[i++] ?? 0) & 0x3f;
      const b2 = (bytes[i++] ?? 0) & 0x3f;
      codePoints.push(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else {
      const b1 = (bytes[i++] ?? 0) & 0x3f;
      const b2 = (bytes[i++] ?? 0) & 0x3f;
      const b3 = (bytes[i++] ?? 0) & 0x3f;
      codePoints.push(((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3);
    }
  }
  let out = "";
  const chunk = 4096;
  for (let offset = 0; offset < codePoints.length; offset += chunk) {
    out += String.fromCodePoint(...codePoints.slice(offset, offset + chunk));
  }
  return out;
}

/** Encodes raw bytes as standard Base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < len ? (bytes[i + 2] ?? 0) : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >> 18) & 0x3f] ?? "";
    out += BASE64_ALPHABET[(triplet >> 12) & 0x3f] ?? "";
    out += i + 1 < len ? (BASE64_ALPHABET[(triplet >> 6) & 0x3f] ?? "") : "=";
    out += i + 2 < len ? (BASE64_ALPHABET[triplet & 0x3f] ?? "") : "=";
  }
  return out;
}

function customValidationError(
  context: string,
  path: readonly PropertyKey[],
  message: string,
  input?: unknown,
): ValidationError {
  return new ValidationError(context, [{ code: "custom", path: [...path], message, input }]);
}

/** Decodes Base64 (or a `data:...;base64,...` URI) into a `Uint8Array`. */
export function decodeBase64(input: string, context = "attachment"): Uint8Array {
  const commaIdx = input.startsWith("data:") ? input.indexOf(",") : -1;
  const raw = (commaIdx >= 0 ? input.slice(commaIdx + 1) : input).replace(/\s+/g, "");
  if (raw.length === 0) return new Uint8Array(0);
  const paddedLen = raw.length % 4 === 0 ? raw.length : raw.length + (4 - (raw.length % 4));
  const padded = raw.padEnd(paddedLen, "=");
  let padCount = 0;
  if (padded.endsWith("==")) padCount = 2;
  else if (padded.endsWith("=")) padCount = 1;

  const outLen = (padded.length / 4) * 3 - padCount;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded.charCodeAt(i);
    const c1 = padded.charCodeAt(i + 1);
    const c2 = padded.charCodeAt(i + 2);
    const c3 = padded.charCodeAt(i + 3);
    const v0 = c0 < 128 ? (BASE64_LOOKUP[c0] ?? -1) : -1;
    const v1 = c1 < 128 ? (BASE64_LOOKUP[c1] ?? -1) : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? (BASE64_LOOKUP[c2] ?? -1) : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? (BASE64_LOOKUP[c3] ?? -1) : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw customValidationError(context, ["data"], "Invalid base64 payload", input);
    }
    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (triplet >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triplet >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triplet & 0xff;
  }
  return out;
}

/** Infers an attachment MIME type from its file extension, or `application/octet-stream`. */
export function inferAttachmentMimeType(fileName: string): AttachmentMimeType {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".tar.gz")) return "application/gzip";
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return DEFAULT_ATTACHMENT_MIME_TYPE;
  const ext = lower.slice(dot);
  return EXTENSION_MIME_TYPES[ext] ?? DEFAULT_ATTACHMENT_MIME_TYPE;
}

/**
 * Normalizes and validates an attachment MIME type, falling back to extension inference
 * when omitted or `application/octet-stream`. Rejects unsafe or unsupported types.
 */
export function normalizeAttachmentMimeType(
  mimeType: string | undefined,
  fileName: string,
  context = "addAttachment",
): AttachmentMimeType {
  const base = mimeType?.split(";")[0]?.trim().toLowerCase();
  if (base === undefined || base === "" || base === DEFAULT_ATTACHMENT_MIME_TYPE) {
    return inferAttachmentMimeType(fileName);
  }
  const canonical = MIME_ALIASES[base] ?? base;
  if (!ALLOWED_MIME_TYPES.has(canonical)) {
    throw customValidationError(
      context,
      ["mimeType"],
      `Unsupported attachment MIME type "${base}"`,
      mimeType,
    );
  }
  return canonical as AttachmentMimeType;
}

/** Whether an attachment's MIME type is UTF-8 text that can be returned or rendered inline. */
export function isTextAttachmentMimeType(mimeType: string): boolean {
  return TEXT_MIME_TYPES.has(mimeType);
}

/** Whether an attachment's MIME type is a raster image that can be previewed inline. */
export function isImageAttachmentMimeType(mimeType: string): boolean {
  return IMAGE_MIME_TYPES.has(mimeType);
}

/** Whether an attachment is a Markdown document (`text/markdown` or `.md`/`.markdown`). */
export function isMarkdownAttachment(attachment: Pick<Attachment, "name" | "mimeType">): boolean {
  return attachment.mimeType === "text/markdown" || /\.(md|markdown)$/i.test(attachment.name);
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

export interface CommentAttachmentReference {
  readonly id: string;
  readonly name?: string | undefined;
}

export interface PromptAttachmentInfo {
  readonly id: string;
  readonly name?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly size?: number | undefined;
}

/** Backwards-compatible alias for `PromptAttachmentInfo` (#BIT-170, #BIT-304). */
export type T3CommentAttachmentInfo = PromptAttachmentInfo;

/**
 * Attachment prepared for inclusion in an agent's initial launch prompt (#BIT-304).
 * Small text attachments carry decoded `textContent` (or raw `data`) to inline; binary,
 * oversized, or unloaded attachments are listed with a `get_attachment` hint.
 */
export interface PromptAttachment extends PromptAttachmentInfo {
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  /** Decoded UTF-8 text when loaded and eligible to be inlined in the prompt. */
  readonly textContent?: string | undefined;
  /** Optional raw attachment bytes (decoded lazily during formatting when eligible). */
  readonly data?: Uint8Array | undefined;
}

/** Maximum size in bytes of a single text attachment inlined in a launch prompt (32 KiB, #BIT-304). */
export const PROMPT_ATTACHMENT_INLINE_MAX_BYTES = 32 * 1024;
/** Maximum combined UTF-8 bytes of all text attachments inlined in one launch prompt (64 KiB, #BIT-304). */
export const PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES = 64 * 1024;

export interface FormatPromptAttachmentsOptions {
  /** Max byte size of a single text attachment to inline. Defaults to `PROMPT_ATTACHMENT_INLINE_MAX_BYTES`. */
  readonly maxInlineBytes?: number | undefined;
  /** Max combined UTF-8 bytes across all inlined attachments. Defaults to `PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES`. */
  readonly maxTotalInlineBytes?: number | undefined;
}

export interface LoadPromptAttachmentsInput {
  readonly taskId: string;
  /** Umbrella/parent task ID when launching a child task (#BIT-304). */
  readonly umbrellaTaskId?: string | null | undefined;
}

export interface LoadPromptAttachmentsOptions extends FormatPromptAttachmentsOptions {
  readonly operationOptions?: OperationOptions | undefined;
}

export interface LaunchPromptAttachments {
  /** Attachments on the task itself, oldest first. */
  readonly taskAttachments: readonly PromptAttachment[];
  /** Attachments on the umbrella/parent task (empty for non-child tasks), oldest first. */
  readonly umbrellaAttachments: readonly PromptAttachment[];
}

export interface FormatLaunchPromptAttachmentsInput {
  readonly taskAttachments?: readonly PromptAttachment[] | undefined;
  readonly umbrellaAttachments?: readonly PromptAttachment[] | undefined;
  /** Ticket code or label of the umbrella task (e.g. `BIT-305`) for the umbrella section heading. */
  readonly umbrellaTaskCode?: string | undefined;
}

export interface FormattedLaunchPromptAttachments {
  readonly taskSection?: string | undefined;
  readonly umbrellaSection?: string | undefined;
}

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/([\\[\]])/g, "\\$1");
}

/**
 * Formats an uploaded task attachment as an inline Markdown image (`![name](/api/attachments/<id>)`)
 * for raster images or a Markdown link (`[name](/api/attachments/<id>)`) for other files (#BIT-170).
 */
export function formatCommentAttachmentMarkdown(
  attachment: Pick<Attachment, "id" | "name" | "mimeType">,
): string {
  const label = escapeMarkdownLinkLabel(attachment.name);
  const url = `/api/attachments/${attachment.id}`;
  return isImageAttachmentMimeType(attachment.mimeType) ? `![${label}](${url})` : `[${label}](${url})`;
}

/**
 * Appends formatted attachment Markdown lines to a comment draft, allowing empty text drafts
 * when one or more attachments are present (#BIT-170).
 */
export function appendAttachmentsToCommentBody(
  body: string,
  attachments: readonly Pick<Attachment, "id" | "name" | "mimeType">[],
): string {
  const trimmed = body.trim();
  if (attachments.length === 0) return trimmed;
  const attachmentMarkdown = attachments.map(formatCommentAttachmentMarkdown).join("\n");
  return trimmed.length > 0 ? `${body.trimEnd()}\n\n${attachmentMarkdown}` : attachmentMarkdown;
}

const MARKDOWN_ATTACHMENT_LINK_PATTERN =
  /!?(?:\[((?:\\.|[^\]])*)\])\((?:https?:\/\/[^/\s)]+)?\/api\/attachments\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[^)\s]+)\)/g;
const BARE_ATTACHMENT_PATH_PATTERN =
  /\/api\/attachments\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\b/g;

/**
 * Extracts deduplicated task attachment references (`/api/attachments/<id>`) from a comment body (#BIT-170).
 */
export function extractCommentAttachmentReferences(body: string): CommentAttachmentReference[] {
  const byId = new Map<string, CommentAttachmentReference>();
  for (const match of body.matchAll(MARKDOWN_ATTACHMENT_LINK_PATTERN)) {
    const rawName = match[1]?.replace(/\\([\\[\]])/g, "$1").trim();
    const id = match[2]?.trim();
    if (!id) continue;
    if (!byId.has(id)) {
      byId.set(id, { id, ...(rawName ? { name: rawName } : {}) });
    }
  }
  for (const match of body.matchAll(BARE_ATTACHMENT_PATH_PATTERN)) {
    const id = match[1]?.trim();
    if (!id || byId.has(id)) continue;
    byId.set(id, { id });
  }
  return [...byId.values()];
}

/**
 * Formats a single attachment reference bullet with a `get_attachment` inspection hint.
 * Shared across comment attachment context and launch prompt attachment sections (#BIT-170, #BIT-304).
 */
export function formatAttachmentReferenceLine(
  att: PromptAttachmentInfo,
  note?: string,
): string {
  const label = att.name ? `\`${att.name}\`` : `attachment \`${att.id}\``;
  const details = [
    `id: \`${att.id}\``,
    ...(att.mimeType ? [att.mimeType] : []),
    ...(att.size !== undefined ? [`${String(att.size)} bytes`] : []),
    ...(note ? [note] : []),
  ].join(", ");
  return `- ${label} (${details}) — inspect with \`get_attachment({ id: "${att.id}" })\``;
}

/**
 * Formats attachment references for a comment/reply prompt so the agent knows which attachments
 * were included with the comment and how to inspect them via `get_attachment` (#BIT-170, #BIT-304).
 */
export function formatCommentAttachmentContext(
  body: string,
  knownAttachments: readonly PromptAttachmentInfo[] = [],
): string {
  const byId = new Map<string, PromptAttachmentInfo>();
  for (const att of knownAttachments) {
    byId.set(att.id, att);
  }
  const refs = extractCommentAttachmentReferences(body);
  const resolved: PromptAttachmentInfo[] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    if (seen.has(ref.id)) continue;
    seen.add(ref.id);
    const known = byId.get(ref.id);
    if (known) {
      resolved.push(known);
    } else {
      resolved.push({ id: ref.id, ...(ref.name ? { name: ref.name } : {}) });
    }
  }

  for (const att of knownAttachments) {
    if (seen.has(att.id)) continue;
    seen.add(att.id);
    resolved.push(att);
  }

  if (resolved.length === 0) return "";

  const lines = resolved.map((att) => formatAttachmentReferenceLine(att));

  return [
    "Attachments included with this comment (call `get_attachment` to inspect):",
    ...lines,
  ].join("\n");
}

/**
 * Backwards-compatible alias for `formatCommentAttachmentContext` (#BIT-170, #BIT-304).
 */
export const formatT3CommentAttachmentContext = formatCommentAttachmentContext;

const TEXT_ATTACHMENT_FENCE_LANG: Readonly<Record<string, string>> = {
  "text/markdown": "markdown",
  "text/plain": "text",
  "text/csv": "csv",
  "application/json": "json",
  "application/yaml": "yaml",
};

function resolveInlineBudget(options?: FormatPromptAttachmentsOptions): {
  maxInlineBytes: number;
  maxTotalInlineBytes: number;
} {
  const maxInlineBytes = Math.max(
    0,
    Math.floor(options?.maxInlineBytes ?? PROMPT_ATTACHMENT_INLINE_MAX_BYTES),
  );
  const maxTotalInlineBytes = Math.max(
    0,
    Math.floor(options?.maxTotalInlineBytes ?? PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES),
  );
  return { maxInlineBytes, maxTotalInlineBytes };
}

function fenceForContent(content: string): string {
  let longest = 0;
  let current = 0;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 96) {
      current++;
      if (current > longest) longest = current;
    } else {
      current = 0;
    }
  }
  return "`".repeat(Math.max(3, longest + 1));
}

function formatInlinedAttachmentBlock(att: PromptAttachment, textContent: string): string {
  const normalized = textContent.replace(/\r\n/g, "\n");
  const body = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  const fence = fenceForContent(body);
  const lang = TEXT_ATTACHMENT_FENCE_LANG[att.mimeType] ?? "";
  return [
    `### \`${att.name}\` (\`${att.mimeType}\`, ${String(att.size)} bytes, id: \`${att.id}\`)`,
    "",
    `${fence}${lang}`,
    body,
    fence,
  ].join("\n");
}

function resolveInlineText(
  att: PromptAttachment,
  budget: { maxInlineBytes: number; remainingTotalBytes: number },
): { text: string } | { note?: string } {
  if (!isTextAttachmentMimeType(att.mimeType)) {
    return {};
  }
  if (att.size > budget.maxInlineBytes) {
    return { note: `too large to inline (${String(budget.maxInlineBytes)}-byte limit)` };
  }
  if (att.size > budget.remainingTotalBytes) {
    return { note: "omitted inline to stay within prompt attachment budget" };
  }
  let text: string | undefined;
  let byteLength: number;
  if (att.textContent !== undefined) {
    text = att.textContent;
    byteLength = encodeUtf8(text).byteLength;
  } else if (att.data !== undefined) {
    byteLength = att.data.byteLength;
    if (byteLength <= budget.maxInlineBytes && byteLength <= budget.remainingTotalBytes) {
      text = decodeUtf8(att.data);
    }
  } else {
    return {};
  }
  if (byteLength > budget.maxInlineBytes) {
    return { note: `too large to inline (${String(budget.maxInlineBytes)}-byte limit)` };
  }
  if (byteLength > budget.remainingTotalBytes) {
    return { note: "omitted inline to stay within prompt attachment budget" };
  }
  if (text === undefined || text.includes("\0")) {
    return {};
  }
  budget.remainingTotalBytes -= byteLength;
  return { text };
}

function formatAttachmentsSectionWithBudget(
  heading: string,
  listIntro: string,
  attachments: readonly PromptAttachment[],
  budget: { maxInlineBytes: number; remainingTotalBytes: number },
): string | undefined {
  if (attachments.length === 0) return undefined;
  const inlinedBlocks: string[] = [];
  const referenceLines: string[] = [];
  for (const att of attachments) {
    const resolved = resolveInlineText(att, budget);
    if ("text" in resolved) {
      inlinedBlocks.push(formatInlinedAttachmentBlock(att, resolved.text));
    } else {
      referenceLines.push(formatAttachmentReferenceLine(att, resolved.note));
    }
  }
  const parts: string[] = [heading];
  if (inlinedBlocks.length > 0) {
    parts.push(...inlinedBlocks);
  }
  if (referenceLines.length > 0) {
    const intro =
      inlinedBlocks.length > 0
        ? "Other attachments (call `get_attachment` to inspect):"
        : listIntro;
    parts.push([intro, ...referenceLines].join("\n"));
  }
  return parts.join("\n\n");
}

async function hydratePromptAttachments(
  storage: StorageProvider,
  attachments: readonly Attachment[],
  budget: { maxInlineBytes: number; remainingTotalBytes: number },
  operationOptions?: OperationOptions,
): Promise<PromptAttachment[]> {
  const prepared: PromptAttachment[] = [];
  for (const att of attachments) {
    if (
      isTextAttachmentMimeType(att.mimeType) &&
      att.size <= budget.maxInlineBytes &&
      att.size <= budget.remainingTotalBytes
    ) {
      const full = await storage.getAttachment(att.id, operationOptions);
      if (
        full &&
        full.data.byteLength <= budget.maxInlineBytes &&
        full.data.byteLength <= budget.remainingTotalBytes
      ) {
        const text = decodeUtf8(full.data);
        if (!text.includes("\0")) {
          budget.remainingTotalBytes -= full.data.byteLength;
          prepared.push({ ...att, textContent: text });
          continue;
        }
      }
    }
    prepared.push({ ...att });
  }
  return prepared;
}

/**
 * Loads attachments for a task and (for child tasks) its umbrella task via `StorageProvider`,
 * hydrating UTF-8 text content only for small text files within the inline size budget so
 * binaries and oversized files avoid unnecessary blob reads (#BIT-304).
 */
export async function loadLaunchPromptAttachments(
  storage: StorageProvider,
  input: LoadPromptAttachmentsInput,
  options?: LoadPromptAttachmentsOptions,
): Promise<LaunchPromptAttachments> {
  const umbrellaId =
    input.umbrellaTaskId && input.umbrellaTaskId !== input.taskId
      ? input.umbrellaTaskId
      : undefined;
  const [rawTaskAttachments, rawUmbrellaAttachments] = await Promise.all([
    storage.getAttachments(input.taskId, options?.operationOptions),
    umbrellaId
      ? storage.getAttachments(umbrellaId, options?.operationOptions)
      : Promise.resolve([] as Attachment[]),
  ]);
  const { maxInlineBytes, maxTotalInlineBytes } = resolveInlineBudget(options);
  const budget = { maxInlineBytes, remainingTotalBytes: maxTotalInlineBytes };
  const taskAttachments = await hydratePromptAttachments(
    storage,
    rawTaskAttachments,
    budget,
    options?.operationOptions,
  );
  const umbrellaAttachments = await hydratePromptAttachments(
    storage,
    rawUmbrellaAttachments,
    budget,
    options?.operationOptions,
  );
  return { taskAttachments, umbrellaAttachments };
}

/**
 * Formats a single Markdown prompt section for a list of prepared attachments (#BIT-304).
 * Small text attachments are inlined in safe fenced blocks; binaries and oversized files are
 * listed with `get_attachment` hints. Returns an empty string when `attachments` is empty.
 */
export function formatPromptAttachmentsSection(
  heading: string,
  attachments: readonly PromptAttachment[],
  options?: FormatPromptAttachmentsOptions,
): string {
  const { maxInlineBytes, maxTotalInlineBytes } = resolveInlineBudget(options);
  return (
    formatAttachmentsSectionWithBudget(
      heading,
      "Attachments (call `get_attachment` to inspect):",
      attachments,
      { maxInlineBytes, remainingTotalBytes: maxTotalInlineBytes },
    ) ?? ""
  );
}

/**
 * Formats the runtime-agnostic `## Attachments` and `## Umbrella Task Attachments` sections
 * for an agent's initial launch prompt using a shared inline byte budget (#BIT-304).
 */
export function formatLaunchPromptAttachmentSections(
  input: FormatLaunchPromptAttachmentsInput,
  options?: FormatPromptAttachmentsOptions,
): FormattedLaunchPromptAttachments {
  const { maxInlineBytes, maxTotalInlineBytes } = resolveInlineBudget(options);
  const budget = { maxInlineBytes, remainingTotalBytes: maxTotalInlineBytes };
  const taskSection = formatAttachmentsSectionWithBudget(
    "## Attachments",
    "Attachments on this task (call `get_attachment` to inspect):",
    input.taskAttachments ?? [],
    budget,
  );
  const umbrellaCode = input.umbrellaTaskCode?.trim();
  const umbrellaHeading = umbrellaCode
    ? `## Umbrella Task Attachments (${umbrellaCode})`
    : "## Umbrella Task Attachments";
  const umbrellaIntro = umbrellaCode
    ? `Attachments on umbrella task ${umbrellaCode} (call \`get_attachment\` to inspect):`
    : "Attachments on the umbrella task (call `get_attachment` to inspect):";
  const umbrellaSection = formatAttachmentsSectionWithBudget(
    umbrellaHeading,
    umbrellaIntro,
    input.umbrellaAttachments ?? [],
    budget,
  );
  return {
    ...(taskSection ? { taskSection } : {}),
    ...(umbrellaSection ? { umbrellaSection } : {}),
  };
}

