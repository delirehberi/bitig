import type { AttachmentContent, StorageProvider } from "@bitig/core";
import { createContext } from "react";

export const AttachmentStorageContext = createContext<StorageProvider | undefined>(undefined);

const SAFE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const SAFE_IMAGE_PROTOCOLS = new Set(["http:", "https:"]);
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-zA-Z0-9+/=]+$/i;
const ATTACHMENT_URL_PATTERN = /^(?:https?:\/\/[^/\s]+)?\/api\/attachments\/([^/?#\s]+)$/;

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;

export function formatByteSize(bytes: number): string {
  if (bytes < BYTES_PER_KB) return `${String(bytes)} B`;
  if (bytes < BYTES_PER_MB) return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
}

export function extractAttachmentIdFromUrl(rawUrl: string): string | null {
  const match = ATTACHMENT_URL_PATTERN.exec(rawUrl.trim());
  return match?.[1] ?? null;
}

export function isSafeHref(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (extractAttachmentIdFromUrl(trimmed) !== null) return true;
  try {
    const parsed = new URL(trimmed);
    return SAFE_LINK_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

export function isSafeImageSrc(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (SAFE_DATA_IMAGE_PATTERN.test(trimmed)) return true;
  if (extractAttachmentIdFromUrl(trimmed) !== null) return true;
  try {
    const parsed = new URL(trimmed);
    return SAFE_IMAGE_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

export function unescapeMarkdownLabel(raw: string): string {
  return raw.replace(/\\([\\[\]])/g, "$1");
}

export function downloadAttachmentContent(loaded: AttachmentContent): void {
  const copy = new Uint8Array(loaded.data.byteLength);
  copy.set(loaded.data);
  const blob = new Blob([copy.buffer], { type: loaded.mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = loaded.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const HEADING_CLASSES: Record<number, string> = {
  1: "m-0 font-display text-base font-bold text-ink",
  2: "m-0 font-display text-sm font-bold text-ink",
  3: "m-0 font-display text-sm font-semibold text-ink",
  4: "m-0 font-display text-xs font-semibold text-ink",
  5: "m-0 font-display text-xs font-semibold text-ink-2",
  6: "m-0 font-display text-xs font-medium text-ink-2",
};
