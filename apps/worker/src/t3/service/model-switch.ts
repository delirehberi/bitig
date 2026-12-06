import {
  formatT3ModelSelection,
  isSameT3ModelSelection,
  type T3ModelSelection,
  type T3ModelSelectionOption,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { configureIdleT3Thread } from "../runtime";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-forward";

/** The model a thread was last recorded with, as a full selection when both model and provider are known. */
export function storedT3ModelSelection(stored: {
  readonly model?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly modelOptions?: readonly T3ModelSelectionOption[] | undefined;
}): T3ModelSelection | undefined {
  if (!stored.model || !stored.providerInstanceId) return undefined;
  return {
    providerInstanceId: stored.providerInstanceId,
    model: stored.model,
    ...(stored.modelOptions ? { options: stored.modelOptions.map((opt) => ({ ...opt })) } : {}),
  };
}

/**
 * Switches a thread to `selection` when it runs a different model (#BIT-119), shared by task replies
 * and project-level follow-ups (#BIT-127). The thread must be waiting or past its turn (see
 * `canSwitchT3Model`); otherwise `T3ModelSwitchConflictError` is thrown before anything changes.
 * Resolves to the from/to labels after a switch, or `undefined` when the model already matches.
 */
export async function switchT3ThreadModel(
  mcpClient: T3McpClient,
  threadId: string,
  stored: {
    readonly model?: string | undefined;
    readonly providerInstanceId?: string | undefined;
    readonly modelOptions?: readonly T3ModelSelectionOption[] | undefined;
  },
  selection: T3ModelSelection,
): Promise<{ from: string; to: string } | undefined> {
  const current = await mcpClient.readThreadModel(threadId);
  const known = current ?? storedT3ModelSelection(stored);
  if (known && isSameT3ModelSelection(known, selection)) {
    return undefined;
  }

  await configureIdleT3Thread(mcpClient, threadId, selection);
  return {
    from: formatT3ModelSelection(known ?? { ...(stored.model ? { model: stored.model } : {}) }),
    to: formatT3ModelSelection(selection),
  };
}

/** Author of the comment Bitig records when a thread switches models. */
export const T3_MODEL_SWITCH_COMMENT_AUTHOR = T3_BITIG_COMMENT_AUTHOR;
