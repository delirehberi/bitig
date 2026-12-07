import { ATTACHMENT_MIME_TYPES, DEFAULT_ATTACHMENT_MIME_TYPE } from "../constants";
import type { AttachmentMimeType, Attachment } from "../types";
import { customValidationError } from "./validation-error";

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
