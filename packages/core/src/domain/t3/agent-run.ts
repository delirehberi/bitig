import { z } from "zod";
import { HierarchyModeSchema, IdSchema, TaskActorSchema, TimestampSchema } from "../schemas";
import { PendingApprovalSchema } from "../approval-gates";
import { RunEndReasonSchema } from "../run-end-reason";
import { T3GitCommitShaSchema, T3GitMetadataSchema } from "./git";
import { T3HostIdSchema } from "./host";
import { T3WorkspaceStrategySchema } from "./launch-modes";
import { T3ModelSelectionOptionsSchema, T3ModelSelectionSchema } from "./models";
import { AgentRunStateSchema } from "./run-states";

const T3_ELAPSED_MS_MAX = Number.MAX_SAFE_INTEGER;

export const AgentRunUsageSchema = z.strictObject({
  /** Wall-clock milliseconds from the run's start to its completion, derived from T3 timestamps (#BIT-163). */
  elapsedMs: z.number().int().nonnegative().max(T3_ELAPSED_MS_MAX).exactOptional(),
});

/** Why a run left a provider during failover (#BIT-297). */
const AGENT_RUN_FAILOVER_REASONS = ["usage_limit", "transient", "entity_not_found", "stale_session"] as const;
export type AgentRunFailoverReason = (typeof AGENT_RUN_FAILOVER_REASONS)[number];

/**
 * One provider a run has been on (#BIT-297). The last entry is the provider the run is on, or the one
 * Bitig is moving it to while the run is `limited`. Earlier entries are never picked again.
 */
export const AgentRunProviderVisitSchema = T3ModelSelectionSchema.extend({
  /** The run level the model was picked at. */
  levelKey: z.string().trim().min(1).max(64).exactOptional(),
  /** When the run started on this provider. */
  startedAt: TimestampSchema,
  /** Progress baseline: the run's head commit when the visit started or last made progress. */
  headSha: T3GitCommitShaSchema.exactOptional(),
  /** Progress baseline: the task's latest checkpoint time when the visit started or last made progress. */
  checkpointAt: TimestampSchema.exactOptional(),
  /** When the one same-provider retry after a temporary provider error was scheduled. */
  retriedAt: TimestampSchema.exactOptional(),
  /** When the run left this provider; absent on the current provider. */
  leftAt: TimestampSchema.exactOptional(),
  leftReason: z.enum(AGENT_RUN_FAILOVER_REASONS).exactOptional(),
  sessionId: z.string().trim().min(1).max(256).exactOptional(),
  supersededBySessionId: z.string().trim().min(1).max(256).exactOptional(),
  supersededAt: TimestampSchema.exactOptional(),
  /** True when the visit starts a new provider session because the resumed one failed at once (#BIT-336). */
  freshSession: z.literal(true).exactOptional(),
  /** True while Bitig holds an in-flight failover continuation lease (occupies a host slot until `resumeAt`). */
  leasing: z.literal(true).exactOptional(),
});
export type AgentRunProviderVisit = z.output<typeof AgentRunProviderVisitSchema>;

const AgentRunFailoverSchema = z.strictObject({
  /**
   * While `limited`: when Bitig next acts on the run. That is a scheduled same-provider retry or a
   * continuation lease (#BIT-297), or the nearest provider reset (#BIT-299).
   */
  resumeAt: TimestampSchema.exactOptional(),
  /** How many times Bitig moved the run to another provider (#BIT-297). Omitted while 0. */
  failoverAttempt: z.number().int().positive().exactOptional(),
  /**
   * Failovers caused by temporary provider errors since the run last made progress (a new checkpoint
   * or commit). The loop guard stops at 3 (#BIT-297). Omitted while 0.
   */
  transientFailures: z.number().int().positive().exactOptional(),
  /** Every provider the run has been on, oldest first (#BIT-297). Omitted until the first failover step. */
  providerHistory: z.array(AgentRunProviderVisitSchema).min(1).exactOptional(),
});
export type AgentRunFailover = z.output<typeof AgentRunFailoverSchema>;

export const AgentRunSchema = z.strictObject({
  ...T3GitMetadataSchema.shape,
  ...AgentRunUsageSchema.shape,
  ...AgentRunFailoverSchema.shape,
  id: IdSchema,
  taskId: IdSchema,
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  threadId: z.string().trim().min(1).max(256),
  link: z.string().trim().min(1).max(2048).exactOptional(),
  state: AgentRunStateSchema,
  pauseRequested: z.literal(true).exactOptional(),
  /** The approval the run asked for and is waiting on (#BIT-288). */
  awaitingApproval: PendingApprovalSchema.exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  /** The provider instance the thread runs on, when known (set at launch with a model, or on a switch). */
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  /** Model options chosen on the last switch (#BIT-119) or resolved at launch (#BIT-186), e.g. the effort level. */
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  /** Where the run's model selection came from (#BIT-186). */
  modelSource: z
    .enum([
      "explicit",
      "explicit_level",
      "profile_override",
      "profile_level",
      "role_default_level",
      "project_default_level",
      "default",
    ])
    .exactOptional(),
  /** The run level key that resolved the model selection, when resolved through a level (#BIT-186). */
  levelKey: z.string().trim().min(1).max(64).exactOptional(),
  /** Reason a higher-precedence run level rule was skipped at launch (#BIT-186). */
  skippedReason: z.string().trim().min(1).max(500).exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  /** On a child task's run: the umbrella task whose session started it (#BIT-141). */
  parentTaskId: IdSchema.exactOptional(),
  /** On an umbrella task's run: the child task it waits on while `waiting_subagent` (#BIT-141). */
  waitingForTaskId: IdSchema.exactOptional(),
  /** Hierarchy semantics active when this run was launched (`legacy` vs `explicit`, #BIT-195). */
  hierarchyMode: HierarchyModeSchema.exactOptional(),
  startedBy: TaskActorSchema.exactOptional(),
  /** The role template the task ran with (#BIT-231); omitted when the task had no role. */
  roleId: IdSchema.exactOptional(),
  /** Template version the role content came from when the run started (#BIT-231). */
  roleTemplateVersion: z.int().positive().exactOptional(),
  /** Template version the organisation's role overrides were made against (#BIT-231). */
  roleForkedFromVersion: z.int().positive().exactOptional(),
  /**
   * The latest T3 event Bitig has seen for the run, stored so silence survives a restart (BIT-393).
   * Omitted until the first activity check.
   */
  lastActivityAt: TimestampSchema.exactOptional(),
  /** When the sweep confirmed the run silent: a successful T3 read showed the thread idle (BIT-393). */
  silentSince: TimestampSchema.exactOptional(),
  /**
   * Why the run ended, or the last thing its thread said when the sweep found it silent (#BIT-459).
   * Kept while `limited`; cleared once the run works again.
   */
  endReason: RunEndReasonSchema.exactOptional(),
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type AgentRun = z.output<typeof AgentRunSchema>;
