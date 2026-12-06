import { z } from "zod";
import { IdSchema } from "../schemas";

export const T3_GIT_TEXT_MAX = 256;
export const T3_PR_URL_MAX = 2048;
export const T3_PR_COUNT_MAX = 100;
export const T3_SHORT_SHA_LENGTH = 7;
export const T3PullRequestUrlSchema = z.url({ protocol: /^https?$/ }).max(T3_PR_URL_MAX);
export const T3DiffStatSchema = z.strictObject({
  filesChanged: z.number().int().nonnegative(),
  insertions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export const T3GitCommitShaSchema = z.string().regex(/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/);
export const T3GitMetadataSchema = z.strictObject({
  branch: z.string().trim().min(1).max(T3_GIT_TEXT_MAX).nullable().exactOptional(),
  headSha: T3GitCommitShaSchema.nullable().exactOptional(),
  /** Absolute path of the git worktree where the session is working (#BIT-190). */
  worktreePath: z.string().trim().min(1).max(1024).nullable().exactOptional(),
  /** Whether uncommitted tracked changes exist in the worktree (#BIT-190). */
  dirty: z.boolean().nullable().exactOptional(),
  /** Alias for `dirty`: whether uncommitted tracked changes exist in the worktree (#BIT-190). */
  uncommittedChanges: z.boolean().nullable().exactOptional(),
  /** Repo-relative file paths changed by the run (#BIT-190). */
  changedPaths: z.array(z.string().trim().min(1).max(1024)).max(500).nullable().exactOptional(),
  /** Tracked changes in the working tree or latest task commit; excludes untracked files. */
  diffStat: T3DiffStatSchema.nullable().exactOptional(),
  pullRequestUrls: z.array(T3PullRequestUrlSchema).max(T3_PR_COUNT_MAX).exactOptional(),
});
export type T3GitMetadata = z.output<typeof T3GitMetadataSchema>;
export const ReportT3GitMetadataInputSchema = z.strictObject({
  taskId: z.string().trim().min(1),
  runId: IdSchema.exactOptional(),
  threadId: z.string().trim().min(1).max(T3_GIT_TEXT_MAX).exactOptional(),
  metadata: T3GitMetadataSchema,
});
export type ReportT3GitMetadataInput = z.output<typeof ReportT3GitMetadataInputSchema>;

/** Records that an umbrella session merged a finished child task's branch into its integration branch (#BIT-190). */
export const ReportChildMergeInputSchema = z.strictObject({
  parentTaskId: z.string().trim().min(1),
  childTaskId: z.string().trim().min(1),
  mergedSha: T3GitCommitShaSchema,
});
export type ReportChildMergeInput = z.output<typeof ReportChildMergeInputSchema>;
