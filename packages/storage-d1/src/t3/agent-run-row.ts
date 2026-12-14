import {
  type AgentRun,
  type AgentRunFailover,
  AgentRunProviderVisitSchema,
  AgentRunSchema,
  type PendingApproval,
  PendingApprovalSchema,
  type RunEndReason,
  RunEndReasonSchema,
  type T3GitMetadata,
  T3GitMetadataSchema,
  toTimestamp,
} from "@bitig/core";
import type { AgentRunRecord } from "../schema";
import { omitNullish, optionalTimestamp, parseModelOptions } from "./values";

const ProviderHistorySchema = AgentRunProviderVisitSchema.array().min(1);

/** Failover fields (#BIT-297); defaults are omitted so runs that never failed over keep their shape. */
function failoverFromRow(row: AgentRunRecord): AgentRunFailover {
  const history = row.providerHistory == null ? undefined : ProviderHistorySchema.safeParse(row.providerHistory);
  if (history && !history.success) console.warn("ignoring invalid agent run provider history", row.id);
  return {
    ...(row.resumeAt != null ? { resumeAt: toTimestamp(new Date(row.resumeAt)) } : {}),
    ...(row.failoverAttempt > 0 ? { failoverAttempt: row.failoverAttempt } : {}),
    ...(row.transientFailures > 0 ? { transientFailures: row.transientFailures } : {}),
    ...(history?.success ? { providerHistory: history.data } : {}),
  };
}

/** A stored approval that no longer parses is dropped rather than failing the whole run read. */
function awaitingApproval(raw: unknown): { awaitingApproval?: PendingApproval } {
  if (raw == null) return {};
  const parsed = PendingApprovalSchema.safeParse(raw);
  return parsed.success ? { awaitingApproval: parsed.data } : {};
}

/** A stored end reason that no longer parses is dropped rather than failing the whole run read. */
function endReason(raw: unknown): { endReason?: RunEndReason } {
  if (raw == null) return {};
  const parsed = RunEndReasonSchema.safeParse(raw);
  if (parsed.success) return { endReason: parsed.data };
  console.warn("ignoring invalid agent run end reason", parsed.error);
  return {};
}

const GIT_COLUMNS = ["branch", "headSha", "diffStat", "pullRequestUrls"] as const;
type GitColumn = (typeof GIT_COLUMNS)[number];
const JSON_GIT_COLUMNS: ReadonlySet<GitColumn> = new Set<GitColumn>(["diffStat", "pullRequestUrls"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseGitField(key: GitColumn, value: unknown): T3GitMetadata {
  const parsed = T3GitMetadataSchema.safeParse({ [key]: value });
  if (parsed.success) return parsed.data;
  console.warn("ignoring invalid agent run Git metadata", key);
  return {};
}

/** The stat is stored flat in the envelope; older rows nest it under `diffStat`. */
function diffStatFromEnvelope(envelope: Record<string, unknown>): T3GitMetadata {
  const { filesChanged, insertions, deletions, diffStat } = envelope;
  if ([filesChanged, insertions, deletions].every((count) => typeof count === "number")) {
    return parseGitField("diffStat", { filesChanged, insertions, deletions });
  }
  return diffStat == null ? {} : parseGitField("diffStat", diffStat);
}

/** The `diff_stat` column also holds the worktree fields that have no column of their own. */
function metadataFromEnvelope(envelope: Record<string, unknown>): T3GitMetadata {
  const metadata = diffStatFromEnvelope(envelope);
  for (const key of [
    "worktreePath",
    "dirty",
    "uncommittedChanges",
    "changedPaths",
    "baseRef",
    "syncedFromBaseAt",
    "syncedFromBaseSha",
    "mergedToBaseAt",
  ] as const) {
    if (envelope[key] == null) continue;
    const parsed = T3GitMetadataSchema.safeParse({ [key]: envelope[key] });
    if (parsed.success) Object.assign(metadata, parsed.data);
  }
  return metadata;
}

function gitColumnMetadata(key: GitColumn, raw: string): T3GitMetadata {
  try {
    const value: unknown = JSON_GIT_COLUMNS.has(key) ? JSON.parse(raw) : raw;
    return key === "diffStat" && isRecord(value) ? metadataFromEnvelope(value) : parseGitField(key, value);
  } catch (err) {
    console.warn("ignoring unreadable agent run Git metadata", key, err);
    return {};
  }
}

function gitMetadataFromRow(row: AgentRunRecord): T3GitMetadata {
  const metadata: T3GitMetadata = {};
  for (const key of GIT_COLUMNS) {
    const raw = row[key];
    if (raw != null) Object.assign(metadata, gitColumnMetadata(key, raw));
  }
  return metadata;
}

export function toAgentRun(row: AgentRunRecord): AgentRun {
  return AgentRunSchema.parse({
    ...gitMetadataFromRow(row),
    id: row.id,
    taskId: row.taskId,
    t3ProjectId: row.t3ProjectId,
    threadId: row.threadId,
    state: row.state,
    ...(row.pauseRequested ? { pauseRequested: true } : {}),
    ...awaitingApproval(row.awaitingApproval),
    ...endReason(row.endReason),
    ...omitNullish({
      hostId: row.hostId,
      link: row.link,
      model: row.model,
      providerInstanceId: row.providerInstanceId,
      modelOptions: parseModelOptions(row.modelOptions),
      modelSource: row.modelSource,
      levelKey: row.levelKey,
      skippedReason: row.modelSkipReason,
      workspaceStrategy: row.workspaceStrategy,
      parentTaskId: row.parentTaskId,
      waitingForTaskId: row.waitingForTaskId,
      hierarchyMode: row.hierarchyMode,
      roleId: row.roleId,
      roleTemplateVersion: row.roleTemplateVersion,
      roleForkedFromVersion: row.roleForkedFromVersion,
      elapsedMs: row.elapsedMs,
      lastActivityAt: optionalTimestamp(row.lastActivityAt),
      silentSince: optionalTimestamp(row.silentSince),
      startedBy: row.startedBy,
    }),
    ...failoverFromRow(row),
    startedAt: toTimestamp(new Date(row.startedAt)),
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  });
}
