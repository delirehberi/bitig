import { and, eq } from "drizzle-orm";
import { agentRuns } from "../schema";
import { toAgentRun } from "./agent-run-row";
import type { T3StoreScope } from "./scope";
import { firstDefined, omitNullish } from "./values";
import { type AgentRun, type T3GitMetadata, T3GitMetadataSchema } from "@bitig/core";

export interface AgentRunGitReport {
  readonly runId?: string | undefined;
  readonly threadId?: string | undefined;
  readonly metadata: T3GitMetadata;
  readonly now?: number | undefined;
}

/** Positional arguments of `T3D1Store.updateAgentRunGitMetadata`. */
export type UpdateAgentRunGitMetadataArgs = [
  taskId: string,
  runId: string | undefined,
  threadId: string | undefined,
  metadata: T3GitMetadata,
  now?: number,
];

const ENVELOPE_KEYS = [
  "diffStat",
  "worktreePath",
  "dirty",
  "uncommittedChanges",
  "changedPaths",
  "baseRef",
  "syncedFromBaseAt",
  "syncedFromBaseSha",
  "mergedToBaseAt",
] as const;

function isEmptyDiff(diffStat: NonNullable<T3GitMetadata["diffStat"]>): boolean {
  return diffStat.filesChanged === 0 && diffStat.insertions === 0 && diffStat.deletions === 0;
}

/** A report of an empty diff keeps a stored non-empty one. */
function nextDiffStat(
  reported: T3GitMetadata["diffStat"],
  stored: T3GitMetadata["diffStat"],
): T3GitMetadata["diffStat"] {
  if (reported === undefined) return stored;
  return reported && isEmptyDiff(reported) && stored ? stored : reported;
}

/** The `diff_stat` JSON: the diff counts plus the worktree fields that have no column of their own. */
function serializeGitEnvelope(reported: T3GitMetadata, stored: T3GitMetadata = {}): string | null {
  const envelope = {
    ...nextDiffStat(reported.diffStat, stored.diffStat),
    ...omitNullish({
      worktreePath: firstDefined(reported.worktreePath, stored.worktreePath),
      dirty: firstDefined(reported.dirty, reported.uncommittedChanges, stored.dirty),
      uncommittedChanges: firstDefined(
        reported.uncommittedChanges,
        stored.uncommittedChanges === undefined ? undefined : reported.dirty,
        stored.uncommittedChanges,
      ),
      changedPaths: firstDefined(reported.changedPaths, stored.changedPaths),
      baseRef: firstDefined(reported.baseRef, stored.baseRef),
      syncedFromBaseAt: firstDefined(reported.syncedFromBaseAt, stored.syncedFromBaseAt),
      syncedFromBaseSha: firstDefined(reported.syncedFromBaseSha, stored.syncedFromBaseSha),
      mergedToBaseAt: firstDefined(reported.mergedToBaseAt, stored.mergedToBaseAt),
    }),
  };
  return Object.keys(envelope).length > 0 ? JSON.stringify(envelope) : null;
} /** Git metadata reported for a run. */
export class AgentRunGitStore {
  constructor(private readonly scope: T3StoreScope) {}

  /** Compare run and thread identity in SQL so a stale report cannot update a replacement run. */
  async updateAgentRunGitMetadata(taskId: string, report: AgentRunGitReport): Promise<AgentRun | undefined> {
    const { runId, threadId, metadata, now = Date.now() } = report;
    if (!runId && !threadId) return undefined;
    const whereClause = and(
      eq(agentRuns.taskId, taskId),
      runId ? eq(agentRuns.id, runId) : undefined,
      threadId ? eq(agentRuns.threadId, threadId) : undefined,
    );
    const parsed = T3GitMetadataSchema.parse(metadata);
    const { branch, headSha, pullRequestUrls } = parsed;

    let diffStat: string | null | undefined;
    if (ENVELOPE_KEYS.some((key) => parsed[key] !== undefined)) {
      const [existing] = await this.scope.db.select().from(agentRuns).where(whereClause).limit(1);
      diffStat = serializeGitEnvelope(parsed, existing && toAgentRun(existing));
    }

    const [row] = await this.scope.db
      .update(agentRuns)
      .set({
        branch,
        headSha,
        diffStat,
        pullRequestUrls: pullRequestUrls && JSON.stringify(pullRequestUrls),
        updatedAt: now,
      })
      .where(whereClause)
      .returning();
    return row && toAgentRun(row);
  }
}
