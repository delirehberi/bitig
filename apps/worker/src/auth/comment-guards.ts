import type { Comment, OperationOptions, StorageProvider } from "@bitig/core";
import { applyUserOpts, assertMinRole, type StorageGuardOptions } from "./guard-options";

type NewComment = Parameters<StorageProvider["addComment"]>[0];

/** Signed-in people cannot spoof authorship; MCP callers keep their name but get the user's identity. */
function addAttributedComment(
  storage: StorageProvider,
  guard: StorageGuardOptions,
  { input, opts }: { input: NewComment; opts: OperationOptions | undefined },
): Promise<Comment> {
  const { user, strictHumanAttribution, isMcp } = guard;
  if (!user || (!strictHumanAttribution && !isMcp)) return storage.addComment(input, opts);
  const identity = {
    authorId: user.id,
    ...(user.avatarUrl !== undefined ? { authorAvatarUrl: user.avatarUrl } : {}),
  };
  const attributed: NewComment = strictHumanAttribution
    ? { ...input, ...identity, authorType: "human", author: user.displayName }
    : { ...input, ...identity };
  return storage.addComment(attributed, applyUserOpts(opts, guard));
}

type CommentGuards = Pick<
  StorageProvider,
  "getComments" | "addComment" | "deleteComment"
>;

export function commentGuards(storage: StorageProvider, guard: StorageGuardOptions): CommentGuards {
  const { orgRole } = guard;
  return {
    getComments: (taskId, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getComments(taskId, opts);
    },
    addComment: (input, opts) => {
      assertMinRole(orgRole, "editor");
      return addAttributedComment(storage, guard, { input, opts });
    },
    deleteComment: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.deleteComment(id, applyUserOpts(opts, guard));
    },
  };
}
