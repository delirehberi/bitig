import {
  buildT3ModelSwitchComment,
  type Comment,
  formatT3ModelSelection,
  isSameT3ModelSelection,
  type T3ModelSelection,
  type T3ModelSelectionOption,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { configureIdleT3Thread } from "../runtime";
import { omitFalsy } from "../records";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import type { T3ServiceDeps } from "./deps";

interface StoredModel {
  readonly model?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly modelOptions?: readonly T3ModelSelectionOption[] | undefined;
}

/** The model a thread was last recorded with, as a full selection when both model and provider are known. */
function storedT3ModelSelection(stored: StoredModel): T3ModelSelection | undefined {
  if (!stored.model || !stored.providerInstanceId) return undefined;
  return {
    providerInstanceId: stored.providerInstanceId,
    model: stored.model,
    ...(stored.modelOptions ? { options: stored.modelOptions.map((opt) => ({ ...opt })) } : {}),
  };
}

/** The from/to labels of a switch to `selection`, or `undefined` when the model already matches. */
export function describeModelSwitch(
  current: T3ModelSelection | undefined,
  stored: StoredModel,
  selection: T3ModelSelection,
): { from: string; to: string } | undefined {
  const known = current ?? storedT3ModelSelection(stored);
  if (known && isSameT3ModelSelection(known, selection)) return undefined;
  return {
    from: formatT3ModelSelection(known ?? omitFalsy({ model: stored.model })),
    to: formatT3ModelSelection(selection),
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
  stored: StoredModel,
  selection: T3ModelSelection,
): Promise<{ from: string; to: string } | undefined> {
  const switched = describeModelSwitch(await mcpClient.readThreadModel(threadId), stored, selection);
  if (switched) await configureIdleT3Thread(mcpClient, threadId, selection);
  return switched;
}

/** Records a model switch on the task, so people see which model answers from here on. */
export async function addModelSwitchComment(
  deps: T3ServiceDeps,
  taskId: string,
  switched: { readonly from: string; readonly to: string },
  actor: string,
): Promise<Comment> {
  return (deps.automaticStorage ?? deps.storage).addComment(
    {
      taskId,
      body: buildT3ModelSwitchComment(switched.from, switched.to),
      authorType: "agent",
      author: T3_BITIG_COMMENT_AUTHOR,
    },
    { actor },
  );
}
