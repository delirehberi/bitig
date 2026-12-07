import { and, eq, inArray } from "drizzle-orm";
import {
  CheckpointSchema,
  IdSchema,
  NotFoundError,
  SaveCheckpointInputSchema,
  buildCheckpoint,
  compareCheckpoints,
  parseOrThrow,
  throwIfAborted,
  type Checkpoint,
  type OperationOptions,
  type SaveCheckpointInput,
} from "@bitig/core";
import { orgTaskIds, type D1Context } from "./context";
import { checkpoints, type CheckpointRecord, type InsertCheckpointRecord } from "./schema";
import { findTaskRow } from "./tasks/queries";

export function recordToCheckpoint(row: CheckpointRecord): Checkpoint {
  return CheckpointSchema.parse({
    id: row.id,
    taskId: row.taskId,
    stepIndex: row.stepIndex,
    status: row.status,
    stateSnapshot: row.stateSnapshot,
    createdAt: new Date(row.createdAt).toISOString(),
    ...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
  });
}

export function checkpointToRecord(checkpoint: Checkpoint): InsertCheckpointRecord {
  return {
    id: checkpoint.id,
    taskId: checkpoint.taskId,
    stepIndex: checkpoint.stepIndex,
    status: checkpoint.status,
    stateSnapshot: checkpoint.stateSnapshot,
    createdAt: Date.parse(checkpoint.createdAt),
    createdBy: checkpoint.createdBy ?? null,
  };
}

export async function getCheckpoints(ctx: D1Context, taskId: string, opts?: OperationOptions): Promise<Checkpoint[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getCheckpoints");
  const rows = await ctx.db
    .select()
    .from(checkpoints)
    .where(and(eq(checkpoints.taskId, validTaskId), inArray(checkpoints.taskId, orgTaskIds(ctx))))
    .all();
  throwIfAborted(opts?.signal);
  return rows.map(recordToCheckpoint).sort(compareCheckpoints);
}

export async function saveCheckpoint(
  ctx: D1Context,
  input: SaveCheckpointInput,
  opts?: OperationOptions,
): Promise<Checkpoint> {
  throwIfAborted(opts?.signal);
  const parsed = parseOrThrow(SaveCheckpointInputSchema, input, "saveCheckpoint");
  const taskRow = await findTaskRow(ctx, parsed.taskId);
  throwIfAborted(opts?.signal);
  if (!taskRow) throw new NotFoundError("task", parsed.taskId);

  const existingRow = await ctx.db
    .select()
    .from(checkpoints)
    .where(and(eq(checkpoints.taskId, parsed.taskId), eq(checkpoints.stepIndex, parsed.stepIndex)))
    .get();
  throwIfAborted(opts?.signal);
  const existing = existingRow ? recordToCheckpoint(existingRow) : undefined;
  const checkpoint = buildCheckpoint(parsed, ctx.deps, existing, opts?.actor);
  const values = checkpointToRecord(checkpoint);
  // The (task, step) unique index makes a concurrent save of the same step update instead of duplicate.
  await ctx.db
    .insert(checkpoints)
    .values(values)
    .onConflictDoUpdate({
      target: [checkpoints.taskId, checkpoints.stepIndex],
      set: { status: values.status, stateSnapshot: values.stateSnapshot, createdBy: values.createdBy },
    });
  throwIfAborted(opts?.signal);
  return checkpoint;
}
