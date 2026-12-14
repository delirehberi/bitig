import { and, eq, isNull, type SQL } from "drizzle-orm";
import { hostHasFreeSlotCondition } from "../host-slot";
import { type AgentRunRecord, agentRuns } from "../schema";
import { endReasonColumnFor } from "./agent-run-end-reason";
import { toAgentRun } from "./agent-run-row";
import type { T3StoreScope } from "./scope";
import { omitUndefined, serializeModelOptions } from "./values";
import type { AgentRun, AgentRunProviderVisit, AgentRunState, T3ModelSelection } from "@bitig/core";

/** Fields a failover step changes on a run (#BIT-297). `null` clears `resumeAt`. */
export interface AgentRunFailoverPatch extends Partial<Pick<AgentRun, "threadId">> {
  link?: string | null | undefined;
  state?: AgentRunState | undefined;
  resumeAt?: string | null | undefined;
  failoverAttempt?: number | undefined;
  transientFailures?: number | undefined;
  providerHistory?: readonly AgentRunProviderVisit[] | undefined;
  /** Moves the run to another model. */
  selection?: T3ModelSelection | undefined;
  /** The level the run continues at; kept through failover. */
  levelKey?: string | undefined;
  /** When true, requires a free host concurrency slot atomically in the same SQL statement (#BIT-300). */
  requireHostSlot?: boolean | undefined;
}

/** The patch's columns; `undefined` fields are left unchanged. */
function failoverColumns(patch: AgentRunFailoverPatch): Partial<AgentRunRecord> {
  const { selection, resumeAt, providerHistory } = patch;
  return omitUndefined({
    state: patch.state,
    ...endReasonColumnFor(patch.state),
    resumeAt: resumeAt == null ? resumeAt : Date.parse(resumeAt),
    threadId: patch.threadId,
    link: patch.link,
    failoverAttempt: patch.failoverAttempt,
    transientFailures: patch.transientFailures,
    providerHistory: providerHistory && [...providerHistory],
    // The level is kept (not cleared as on a person's switch), so the run stays comparable to its level.
    ...(selection
      ? {
          model: selection.model,
          providerInstanceId: selection.providerInstanceId,
          modelOptions: serializeModelOptions(selection.options),
          modelSkipReason: null,
        }
      : {}),
    levelKey: patch.levelKey,
  });
}

function isObservedRun(observed: AgentRun): SQL | undefined {
  return and(
    eq(agentRuns.taskId, observed.taskId),
    eq(agentRuns.id, observed.id),
    eq(agentRuns.threadId, observed.threadId),
    eq(agentRuns.state, observed.state),
    observed.resumeAt === undefined
      ? isNull(agentRuns.resumeAt)
      : eq(agentRuns.resumeAt, Date.parse(observed.resumeAt)),
    eq(agentRuns.failoverAttempt, observed.failoverAttempt ?? 0),
    eq(agentRuns.transientFailures, observed.transientFailures ?? 0),
  );
}

/** Provider failover steps of a run. */
export class AgentRunFailoverStore {
  constructor(private readonly scope: T3StoreScope) {}

  /**
   * Compare-and-set update for provider failover (#BIT-297). Applies `patch` only while the stored run
   * is still the `observed` run (same run, thread, state, `resumeAt` and failover counters), so the
   * cron and concurrent live polls act on a stopped run once. Every failover step changes one of
   * those fields. Resolves to `undefined` when the run changed in the meantime.
   */
  async claimAgentRunFailover(
    observed: AgentRun,
    patch: AgentRunFailoverPatch,
    now = Date.now(),
  ): Promise<AgentRun | undefined> {
    const { taskId, hostId } = observed;
    if (!(await this.scope.canAccessTask(taskId))) return undefined;
    const hasFreeSlot =
      patch.requireHostSlot && hostId
        ? hostHasFreeSlotCondition({ orgId: this.scope.orgId, hostId, excludeTaskId: taskId, now })
        : undefined;
    const rows = await this.scope.db
      .update(agentRuns)
      .set({ ...failoverColumns(patch), updatedAt: now })
      .where(and(isObservedRun(observed), hasFreeSlot))
      .returning();
    const row = rows[0];
    return row ? toAgentRun(row) : undefined;
  }
}
