import type { StorageProvider, OperationOptions } from "../../storage/provider";
import type { Attachment } from "../types";
import type { PromptAttachment, LoadPromptAttachmentsInput, LoadPromptAttachmentsOptions, LaunchPromptAttachments } from "./prompt-model";
import { isTextAttachmentMimeType } from "./mime";
import { decodeUtf8 } from "./utf8";
import { resolveInlineBudget } from "./prompt-format";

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
