import { and, asc, desc, eq, inArray, like } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
  RunMilestoneDetailSchema,
  RunMilestoneSchema,
  approvalMilestoneKey,
  defaultIdGenerator,
  runMilestoneKey,
  toTimestamp,
  type AgentRun,
  type RunMilestone,
  type RunMilestoneDetail,
} from "@bitig/core";
import { runMilestones } from "./run-milestone-schema";

/** Newest milestones returned for one task; older runs beyond it are not shown. */
const RUN_MILESTONE_LIST_LIMIT = 300;

export interface SaveRunMilestoneInput {
  readonly run: Pick<AgentRun, "id" | "taskId" | "startedAt" | "model">;
  readonly detail: RunMilestoneDetail;
  /** Epoch milliseconds. */
  readonly now: number;
}

export interface ClaimTurnNudgeInput {
  readonly run: Pick<AgentRun, "id" | "taskId" | "startedAt" | "model">;
  readonly phase: "nudged" | "escalated";
  readonly progressKey: string;
  readonly turnCompletedAt: string;
  readonly now: number;
}

function isoAt(epochMs: number): string {
  return toTimestamp(new Date(epochMs));
}

function toRunMilestone(row: typeof runMilestones.$inferSelect): RunMilestone {
  return RunMilestoneSchema.parse({
    id: row.id,
    taskId: row.taskId,
    runId: row.runId,
    runStartedAt: isoAt(row.runStartedAt),
    ...(row.runModel !== null ? { runModel: row.runModel } : {}),
    createdAt: isoAt(row.createdAt),
    updatedAt: isoAt(row.updatedAt),
    detail: row.detail,
  });
}

/**
 * Worker-only D1 store for run milestones (#BIT-285). It does not scope by organisation: callers
 * check access to the task through the organisation-scoped storage first.
 */
export class D1RunMilestoneStore {
  private readonly db: DrizzleD1Database;

  constructor(d1: D1Database) {
    this.db = drizzle(d1);
  }

  async getTurnNudge(taskId: string, runId: string, progressKey: string): Promise<RunMilestone | undefined> {
    const row = await this.db
      .select()
      .from(runMilestones)
      .where(
        and(
          eq(runMilestones.taskId, taskId),
          eq(runMilestones.runId, runId),
          eq(runMilestones.key, `turn_nudge:nudged:${progressKey}`),
        ),
      )
      .get();
    return row ? toRunMilestone(row) : undefined;
  }

  /** Claims one nudge/escalation phase atomically for a progress period. */
  async claimTurnNudge(input: ClaimTurnNudgeInput): Promise<boolean> {
    const detail: RunMilestoneDetail = {
      kind: "turn_nudge",
      phase: input.phase,
      progressKey: input.progressKey,
      turnCompletedAt: input.turnCompletedAt,
    };
    const [row] = await this.db
      .insert(runMilestones)
      .values({
        id: defaultIdGenerator(),
        taskId: input.run.taskId,
        runId: input.run.id,
        key: runMilestoneKey(detail),
        detail: RunMilestoneDetailSchema.parse(detail),
        runStartedAt: Date.parse(input.run.startedAt),
        runModel: input.run.model ?? null,
        createdAt: input.now,
        updatedAt: input.now,
      })
      .onConflictDoNothing({ target: [runMilestones.runId, runMilestones.key] })
      .returning({ id: runMilestones.id });
    return row !== undefined;
  }

  async releaseTurnNudge(runId: string, progressKey: string): Promise<void> {
    await this.db
      .delete(runMilestones)
      .where(and(eq(runMilestones.runId, runId), eq(runMilestones.key, `turn_nudge:nudged:${progressKey}`)));
  }

  async getControl(taskId: string, runId: string, requestId: string): Promise<RunMilestone | undefined> {
    const keys = ["steered", "pause_requested", "resumed", "stopped"].map((kind) => `${kind}:${requestId}`);
    const row = await this.db
      .select()
      .from(runMilestones)
      .where(and(eq(runMilestones.taskId, taskId), eq(runMilestones.runId, runId), inArray(runMilestones.key, keys)))
      .get();
    return row ? toRunMilestone(row) : undefined;
  }

  /** The `blocked` milestone of an approval the run asked for (#BIT-288). */
  async getApproval(taskId: string, runId: string, approvalId: string): Promise<RunMilestone | undefined> {
    const row = await this.db
      .select()
      .from(runMilestones)
      .where(
        and(
          eq(runMilestones.taskId, taskId),
          eq(runMilestones.runId, runId),
          eq(runMilestones.key, approvalMilestoneKey(approvalId)),
        ),
      )
      .get();
    return row ? toRunMilestone(row) : undefined;
  }

  /** Upserts the run's milestone with this detail's key, keeping its ID and creation time. */
  async save({ run, detail, now }: SaveRunMilestoneInput): Promise<RunMilestone> {
    const parsed = RunMilestoneDetailSchema.parse(detail);
    const latest = { detail: parsed, runModel: run.model ?? null, updatedAt: now };
    const [row] = await this.db
      .insert(runMilestones)
      .values({
        ...latest,
        id: defaultIdGenerator(),
        taskId: run.taskId,
        runId: run.id,
        key: runMilestoneKey(parsed),
        runStartedAt: Date.parse(run.startedAt),
        createdAt: now,
      })
      .onConflictDoUpdate({ target: [runMilestones.runId, runMilestones.key], set: latest })
      .returning();
    if (!row) throw new Error(`saving a run milestone for task ${run.taskId} returned no row`);
    return toRunMilestone(row);
  }

  /** Alert insertion is atomic: reconnects and restarted pollers never replace or repeat it. */
  async saveStuck({ run, detail, now }: SaveRunMilestoneInput): Promise<RunMilestone | undefined> {
    const parsed = RunMilestoneDetailSchema.parse(detail);
    if (parsed.kind !== "stuck") throw new Error("saveStuck requires a stuck milestone");
    const [row] = await this.db
      .insert(runMilestones)
      .values({
        id: defaultIdGenerator(),
        taskId: run.taskId,
        runId: run.id,
        key: runMilestoneKey(parsed),
        runStartedAt: Date.parse(run.startedAt),
        runModel: run.model ?? null,
        detail: parsed,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: [runMilestones.runId, runMilestones.key] })
      .returning();
    return row ? toRunMilestone(row) : undefined;
  }

  async listStuck(taskId: string, runId: string): Promise<RunMilestone[]> {
    const rows = await this.db
      .select()
      .from(runMilestones)
      .where(and(eq(runMilestones.taskId, taskId), eq(runMilestones.runId, runId), like(runMilestones.key, "stuck:%")))
      .orderBy(asc(runMilestones.createdAt));
    return rows.map(toRunMilestone);
  }

  /** The task's milestones, oldest first. */
  async listByTask(taskId: string): Promise<RunMilestone[]> {
    const rows = await this.db
      .select()
      .from(runMilestones)
      .where(eq(runMilestones.taskId, taskId))
      .orderBy(desc(runMilestones.createdAt), asc(runMilestones.id))
      .limit(RUN_MILESTONE_LIST_LIMIT);
    return rows.reverse().map(toRunMilestone);
  }
}
