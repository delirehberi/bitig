import { type T3GitMetadata, T3GitMetadataSchema, T3PullRequestUrlSchema } from "@bitig/core";
import type { T3CallTool } from "./session";
import { isRecord, omitUndefined, parseItems } from "../records";

function parsePullRequestUrl(raw: unknown): string | undefined {
  return isRecord(raw) ? T3PullRequestUrlSchema.safeParse(raw.url).data : undefined;
}

/** The thread's pull request links. One malformed entry makes the whole list unknown. */
function parsePullRequestUrls(thread: Record<string, unknown>): string[] | undefined {
  const { pullRequests, linkedPullRequest } = thread;
  if (pullRequests === undefined) {
    const url = parsePullRequestUrl(linkedPullRequest);
    return url === undefined ? undefined : [url];
  }
  const urls = parseItems(pullRequests, parsePullRequestUrl);
  return Array.isArray(pullRequests) && urls.length === pullRequests.length ? [...new Set(urls)] : undefined;
}

/** Only parse documented, thread-scoped fields; malformed optional data must not clear saved values. */
export function parseThreadGitMetadata(raw: unknown): T3GitMetadata {
  if (!isRecord(raw) || Array.isArray(raw)) return {};
  const fields = omitUndefined({
    branch: raw.branch,
    worktreePath: raw.worktreePath,
    pullRequestUrls: parsePullRequestUrls(raw),
  });
  const metadata: T3GitMetadata = {};
  for (const [key, value] of Object.entries(fields)) {
    Object.assign(metadata, T3GitMetadataSchema.safeParse({ [key]: value }).data);
  }
  return metadata;
}

const T3_WORKTREE_LIST_LIMIT = 200;

/**
 * Extracts the current checked-out local branch from `t3_worktree_list` (`refs[]`),
 * used when `t3_thread_read` has `branch: null` (for example on root-checkout threads).
 */
export function parseWorktreeCurrentBranch(raw: unknown): string | undefined {
  if (!isRecord(raw)) return undefined;
  const currentBranches = parseItems(raw.refs, (ref) => {
    if (!isRecord(ref) || ref.current !== true || ref.isRemote === true || typeof ref.name !== "string")
      return undefined;
    return T3GitMetadataSchema.safeParse({ branch: ref.name }).data?.branch ?? undefined;
  });
  return currentBranches[0];
}

/** Reads the branch checked out for a thread, or `undefined` when T3 cannot say. */
export async function readWorktreeBranch(callTool: T3CallTool, threadId: string): Promise<string | undefined> {
  const payload = await callTool("t3_worktree_list", {
    threadId,
    refKind: "local",
    limit: T3_WORKTREE_LIST_LIMIT,
  }).catch((): Record<string, unknown> => ({}));
  return parseWorktreeCurrentBranch(payload);
}
