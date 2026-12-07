import type { FormatPromptAttachmentsOptions, PromptAttachment, FormatLaunchPromptAttachmentsInput, FormattedLaunchPromptAttachments } from "./prompt-model";
import { PROMPT_ATTACHMENT_INLINE_MAX_BYTES, PROMPT_ATTACHMENT_INLINE_TOTAL_MAX_BYTES } from "./prompt-model";
import { isTextAttachmentMimeType } from "./mime";
import { encodeUtf8, decodeUtf8 } from "./utf8";
import { formatAttachmentReferenceLine } from "./comments";

const TEXT_ATTACHMENT_FENCE_LANG: Readonly<Record<string, string>> = {
  "text/markdown": "markdown",
  "text/plain": "text",
  "text/csv": "csv",
  "application/json": "json",
  "application/yaml": "yaml",
};

export function resolveInlineBudget(options?: FormatPromptAttachmentsOptions): {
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

interface InlineBudget {
  maxInlineBytes: number;
  remainingTotalBytes: number;
}

/** The note explaining why `byteLength` bytes cannot be inlined, or `undefined` when they fit. */
function overBudgetNote(byteLength: number, budget: InlineBudget): string | undefined {
  if (byteLength > budget.maxInlineBytes) {
    return `too large to inline (${String(budget.maxInlineBytes)}-byte limit)`;
  }
  if (byteLength > budget.remainingTotalBytes) {
    return "omitted inline to stay within prompt attachment budget";
  }
  return undefined;
}

/** The attachment's text and its byte size; text stays undecoded when the bytes are over budget. */
function attachmentText(
  att: PromptAttachment,
  budget: InlineBudget,
): { text: string | undefined; byteLength: number } | undefined {
  if (att.textContent !== undefined) {
    return { text: att.textContent, byteLength: encodeUtf8(att.textContent).byteLength };
  }
  if (att.data === undefined) return undefined;
  const fits = overBudgetNote(att.data.byteLength, budget) === undefined;
  return { text: fits ? decodeUtf8(att.data) : undefined, byteLength: att.data.byteLength };
}

function resolveInlineText(
  att: PromptAttachment,
  budget: InlineBudget,
): { text: string } | { note?: string } {
  if (!isTextAttachmentMimeType(att.mimeType)) return {};
  const declaredNote = overBudgetNote(att.size, budget);
  if (declaredNote !== undefined) return { note: declaredNote };
  const content = attachmentText(att, budget);
  if (content === undefined) return {};
  const note = overBudgetNote(content.byteLength, budget);
  if (note !== undefined) return { note };
  if (content.text === undefined || content.text.includes("\0")) return {};
  budget.remainingTotalBytes -= content.byteLength;
  return { text: content.text };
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
