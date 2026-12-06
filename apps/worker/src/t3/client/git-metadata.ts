import { type T3GitMetadata, T3GitMetadataSchema, T3PullRequestUrlSchema } from "@bitig/core";

/** Only parse documented, thread-scoped fields; malformed optional data must not clear saved values. */
export function parseThreadGitMetadata(raw: unknown): T3GitMetadata {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const thread = raw as Record<string, unknown>;
  const metadata: T3GitMetadata = {};
  const branch = T3GitMetadataSchema.safeParse({ branch: thread.branch });
  if (thread.branch !== undefined && branch.success) Object.assign(metadata, branch.data);
  if (thread.worktreePath !== undefined) {
    const worktreePath = T3GitMetadataSchema.safeParse({ worktreePath: thread.worktreePath });
    if (worktreePath.success) Object.assign(metadata, worktreePath.data);
  }
  const prs = thread.pullRequests;
  if (Array.isArray(prs)) {
    const urls: string[] = [];
    for (const pr of prs) {
      if (!pr || typeof pr !== "object") return metadata;
      const parsed = T3PullRequestUrlSchema.safeParse((pr as Record<string, unknown>).url);
      if (!parsed.success) return metadata;
      urls.push(parsed.data);
    }
    const parsed = T3GitMetadataSchema.safeParse({ pullRequestUrls: [...new Set(urls)] });
    if (parsed.success) Object.assign(metadata, parsed.data);
  } else if (prs === undefined && thread.linkedPullRequest && typeof thread.linkedPullRequest === "object") {
    const parsed = T3PullRequestUrlSchema.safeParse((thread.linkedPullRequest as Record<string, unknown>).url);
    if (parsed.success) metadata.pullRequestUrls = [parsed.data];
  }
  return metadata;
}

/**
 * Extracts the current checked-out local branch from `t3_worktree_list` (`refs[]`),
 * used when `t3_thread_read` has `branch: null` (for example on root-checkout threads).
 */
export function parseWorktreeCurrentBranch(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const refs = (raw as Record<string, unknown>).refs;
  if (!Array.isArray(refs)) return undefined;
  for (const ref of refs) {
    if (!ref || typeof ref !== "object") continue;
    const rec = ref as Record<string, unknown>;
    if (rec.current !== true || rec.isRemote === true || typeof rec.name !== "string") continue;
    const parsed = T3GitMetadataSchema.safeParse({ branch: rec.name });
    if (parsed.success && typeof parsed.data.branch === "string") {
      return parsed.data.branch;
    }
  }
  return undefined;
}
