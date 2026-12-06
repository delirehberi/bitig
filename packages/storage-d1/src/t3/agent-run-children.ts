import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { type AgentRunChildRecord, agentRunChildren } from "../schema";
import { ignoreMissingTable, type T3StoreScope } from "./scope";
import { firstDefined, nonEmptyTrimmed, orNull } from "./values";
import {
  type AgentRunChild,
  AgentRunChildSchema,
  type AgentRunChildState,
  AgentRunChildStateSchema,
  NotFoundError,
  parseOrThrow,
  toTimestamp,
} from "@bitig/core";

export interface AddAgentRunChildInput {
  parentTaskId: string;
  childTaskId: string;
  state?: AgentRunChildState | undefined;
  branch?: string | null | undefined;
  headSha?: string | null | undefined;
  startedAt?: number | undefined;
  finishedAt?: number | null | undefined;
}

export interface UpdateAgentRunChildInput {
  state?: AgentRunChildState | undefined;
  branch?: string | null | undefined;
  headSha?: string | null | undefined;
  mergedAt?: number | null | undefined;
  mergedSha?: string | null | undefined;
  finishedAt?: number | null | undefined;
  now?: number | undefined;
}

export function toAgentRunChild(row: AgentRunChildRecord): AgentRunChild {
  return AgentRunChildSchema.parse({
    parentTaskId: row.parentTaskId,
    childTaskId: row.childTaskId,
    state: row.state,
    ...(row.branch !== null ? { branch: row.branch } : {}),
    ...(row.headSha !== null ? { headSha: row.headSha } : {}),
    ...(row.mergedAt !== null ? { mergedAt: toTimestamp(new Date(row.mergedAt)) } : {}),
    ...(row.mergedSha !== null ? { mergedSha: row.mergedSha } : {}),
    startedAt: toTimestamp(new Date(row.startedAt)),
    ...(row.finishedAt !== null ? { finishedAt: toTimestamp(new Date(row.finishedAt)) } : {}),
  });
}

export interface ClaimAgentRunChildInput {
  state: Exclude<AgentRunChildState, "running">;
  branch?: string | null | undefined;
  headSha?: string | null | undefined;
  finishedAt?: number | null | undefined;
  now?: number | undefined;
}

function isChildRow(parentTaskId: string, childTaskId: string): SQL | undefined {
  return and(eq(agentRunChildren.parentTaskId, parentTaskId), eq(agentRunChildren.childTaskId, childTaskId));
}

function parseEpoch(timestamp: string | undefined): number | undefined {
  return timestamp ? Date.parse(timestamp) : undefined;
}

/** A patched text column: `undefined` keeps the stored text and a blank value clears it. */
function nextText(value: string | null | undefined, stored: string | undefined): string | null {
  return value === undefined ? orNull(stored) : nonEmptyTrimmed(value);
}

/** A running child has no finish time; an ended one keeps its first. */
function nextFinishedAt(
  patch: UpdateAgentRunChildInput,
  state: AgentRunChildState,
  stored: string | undefined,
): number | null {
  if (patch.finishedAt !== undefined) return patch.finishedAt;
  return state === "running" ? null : (parseEpoch(stored) ?? patch.now ?? Date.now());
}

/** Child sessions of umbrella tasks (#BIT-185, #BIT-189, #BIT-190). */
export class AgentRunChildStore {
  constructor(
    private readonly scope: T3StoreScope,
  ) {}

  async addAgentRunChild(input: AddAgentRunChildInput): Promise<AgentRunChild> {
    const { parentTaskId, childTaskId, startedAt = Date.now() } = input;
    for (const taskId of [parentTaskId, childTaskId]) {
      if (!(await this.scope.canAccessTask(taskId))) throw new NotFoundError("task", taskId);
    }
    const state = parseOrThrow(
      AgentRunChildStateSchema,
      input.state ?? "running",
      "addAgentRunChild state",
    );
    const defaultFinishedAt = state === "running" ? null : startedAt;
    const columns = {
      state,
      branch: nonEmptyTrimmed(input.branch),
      headSha: nonEmptyTrimmed(input.headSha),
      mergedAt: null,
      mergedSha: null,
      startedAt,
      finishedAt: input.finishedAt === undefined ? defaultFinishedAt : input.finishedAt,
    };

    const record: AgentRunChildRecord = { parentTaskId, childTaskId, ...columns };
    await this.scope.db
      .insert(agentRunChildren)
      .values(record)
      .onConflictDoUpdate({
        target: [agentRunChildren.parentTaskId, agentRunChildren.childTaskId],
        set: columns,
      });
    return toAgentRunChild(record);
  }

  async getAgentRunChild(
    parentTaskId: string,
    childTaskId: string,
  ): Promise<AgentRunChild | undefined> {
    if (!(await this.scope.canAccessTask(parentTaskId))) return undefined;
    const rows = await this.scope.db
      .select()
      .from(agentRunChildren)
      .where(isChildRow(parentTaskId, childTaskId))
      .limit(1);
    const row = rows[0];
    return row ? toAgentRunChild(row) : undefined;
  }

  async listAgentRunChildren(parentTaskId: string): Promise<AgentRunChild[]> {
    if (!(await this.scope.canAccessTask(parentTaskId))) return [];
    const rows = await this.scope.db
      .select()
      .from(agentRunChildren)
      .where(eq(agentRunChildren.parentTaskId, parentTaskId))
      .orderBy(asc(agentRunChildren.startedAt), asc(agentRunChildren.childTaskId));
    return rows.map(toAgentRunChild);
  }

  async listAllAgentRunChildren(): Promise<AgentRunChild[]> {
    const rows = await ignoreMissingTable(
      this.scope.db
        .select()
        .from(agentRunChildren)
        .where(
          this.scope.explicitOrgScope
            ? inArray(agentRunChildren.parentTaskId, this.scope.orgTaskIds())
            : undefined,
        )
        .orderBy(
          asc(agentRunChildren.startedAt),
          asc(agentRunChildren.parentTaskId),
          asc(agentRunChildren.childTaskId),
        ),
      [],
    );
    return rows.map(toAgentRunChild);
  }

  async listAgentRunParentsForChild(childTaskId: string): Promise<AgentRunChild[]> {
    if (!(await this.scope.canAccessTask(childTaskId))) return [];
    const rows = await this.scope.db
      .select()
      .from(agentRunChildren)
      .where(eq(agentRunChildren.childTaskId, childTaskId))
      .orderBy(asc(agentRunChildren.startedAt), asc(agentRunChildren.parentTaskId));
    return rows.map(toAgentRunChild);
  }

  async updateAgentRunChild(
    parentTaskId: string,
    childTaskId: string,
    patch: UpdateAgentRunChildInput,
  ): Promise<AgentRunChild | undefined> {
    const existing = await this.getAgentRunChild(parentTaskId, childTaskId);
    if (!existing) return undefined;

    const state =
      patch.state !== undefined
        ? parseOrThrow(AgentRunChildStateSchema, patch.state, "updateAgentRunChild state")
        : existing.state;
    const rows = await this.scope.db
      .update(agentRunChildren)
      .set({
        state,
        branch: nextText(patch.branch, existing.branch),
        headSha: nextText(patch.headSha, existing.headSha),
        mergedAt: orNull(firstDefined(patch.mergedAt, parseEpoch(existing.mergedAt))),
        mergedSha: nextText(patch.mergedSha, existing.mergedSha),
        finishedAt: nextFinishedAt(patch, state, existing.finishedAt),
      })
      .where(isChildRow(parentTaskId, childTaskId))
      .returning();
    const row = rows[0];
    return row ? toAgentRunChild(row) : undefined;
  }

  /**
   * Transitions a child from `running` to a non-running state (`done`, `failed`, `needs_human`,
   * `stopped`) in a single conditional update (#BIT-185, #BIT-189). Only one concurrent caller
   * can claim a running child's transition.
   */
  async claimAgentRunChild(
    parentTaskId: string,
    childTaskId: string,
    patch: ClaimAgentRunChildInput,
  ): Promise<AgentRunChild | undefined> {
    if (!(await this.scope.canAccessTask(parentTaskId))) return undefined;
    const { branch, headSha, now = Date.now(), finishedAt = now } = patch;
    const state = parseOrThrow(
      AgentRunChildStateSchema,
      patch.state,
      "claimAgentRunChild state",
    );
    const rows = await this.scope.db
      .update(agentRunChildren)
      .set({
        state,
        ...(branch !== undefined ? { branch: nonEmptyTrimmed(branch) } : {}),
        ...(headSha !== undefined ? { headSha: nonEmptyTrimmed(headSha) } : {}),
        finishedAt,
      })
      .where(and(isChildRow(parentTaskId, childTaskId), eq(agentRunChildren.state, "running")))
      .returning();
    const row = rows[0];
    return row ? toAgentRunChild(row) : undefined;
  }

  async recordAgentRunChildMerge(
    parentTaskId: string,
    childTaskId: string,
    patch: { mergedSha: string; mergedAt?: number },
  ): Promise<AgentRunChild | undefined> {
    const mergedAt = patch.mergedAt ?? Date.now();
    return await this.updateAgentRunChild(parentTaskId, childTaskId, {
      mergedSha: patch.mergedSha,
      mergedAt,
      now: mergedAt,
    });
  }

  async removeAgentRunChild(parentTaskId: string, childTaskId: string): Promise<boolean> {
    if (!(await this.scope.canAccessTask(parentTaskId))) return false;
    const deleted = await this.scope.db
      .delete(agentRunChildren)
      .where(isChildRow(parentTaskId, childTaskId))
      .returning({ childTaskId: agentRunChildren.childTaskId });
    return deleted.length > 0;
  }

  async clearAgentRunChildren(parentTaskId: string): Promise<number> {
    if (!(await this.scope.canAccessTask(parentTaskId))) return 0;
    const deleted = await this.scope.db
      .delete(agentRunChildren)
      .where(eq(agentRunChildren.parentTaskId, parentTaskId))
      .returning({ childTaskId: agentRunChildren.childTaskId });
    return deleted.length;
  }
}
