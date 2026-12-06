import {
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
  type Task,
} from "@bitig/core";
import { locked, type MarkdownContext, type Signal } from "./context";
import { decodeCheckpoint, encodeCheckpoint } from "./format/codec";
import { checkpointFilePath, checkpointIdFromFileName, checkpointsDirPath } from "./layout";
import { ensureDir, readRecords } from "./scan";
import { locateTask } from "./tasks/locate";

interface TaskRef {
  readonly projectId: string;
  readonly taskId: string;
}

/** One task's checkpoints, unsorted; call under the lock. */
export function readTaskCheckpoints(
  ctx: MarkdownContext,
  { projectId, taskId }: TaskRef,
  signal: Signal,
): Promise<Checkpoint[]> {
  return readRecords(
    ctx,
    {
      dir: checkpointsDirPath(projectId, taskId),
      idFromFileName: checkpointIdFromFileName,
      filePath: (id) => checkpointFilePath(projectId, taskId, id),
      decode: (id, text, filePath) => decodeCheckpoint(taskId, id, text, filePath),
    },
    signal,
  );
}

/** Checkpoints of `tasks` in one project, ordered by task then step; call under the lock. */
export async function readProjectCheckpoints(
  ctx: MarkdownContext,
  { projectId, tasks }: { projectId: string; tasks: readonly Task[] },
  signal: Signal,
): Promise<Checkpoint[]> {
  const checkpoints: Checkpoint[] = [];
  for (const task of tasks) {
    throwIfAborted(signal);
    const ref = { projectId, taskId: task.id };
    checkpoints.push(...(await readTaskCheckpoints(ctx, ref, signal)).sort(compareCheckpoints));
  }
  return checkpoints;
}

/** Writes checkpoints into their tasks' checkpoint directories in `projectId`; call under the lock. */
export async function writeCheckpoints(
  ctx: MarkdownContext,
  { projectId, checkpoints }: { projectId: string; checkpoints: readonly Checkpoint[] },
  signal: Signal,
): Promise<void> {
  const readyDirs = new Set<string>();
  for (const checkpoint of checkpoints) {
    throwIfAborted(signal);
    const dir = checkpointsDirPath(projectId, checkpoint.taskId);
    if (!readyDirs.has(dir)) {
      await ensureDir(ctx, dir, signal);
      readyDirs.add(dir);
    }
    await ctx.fs.writeTextAtomic(
      checkpointFilePath(projectId, checkpoint.taskId, checkpoint.id),
      encodeCheckpoint(checkpoint),
      { signal },
    );
  }
}

export async function getCheckpoints(
  ctx: MarkdownContext,
  taskId: string,
  opts?: OperationOptions,
): Promise<Checkpoint[]> {
  throwIfAborted(opts?.signal);
  const validTaskId = parseOrThrow(IdSchema, taskId, "getCheckpoints");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateTask(ctx, validTaskId, opts?.signal);
    if (found === null) return [];
    const ref = { projectId: found.projectId, taskId: validTaskId };
    const checkpoints = await readTaskCheckpoints(ctx, ref, opts?.signal);
    return checkpoints.sort(compareCheckpoints);
  });
}

export async function saveCheckpoint(
  ctx: MarkdownContext,
  input: SaveCheckpointInput,
  opts?: OperationOptions,
): Promise<Checkpoint> {
  throwIfAborted(opts?.signal);
  const parsed = parseOrThrow(SaveCheckpointInputSchema, input, "saveCheckpoint");

  return locked(ctx, opts?.signal, async () => {
    const found = await locateTask(ctx, parsed.taskId, opts?.signal);
    if (found === null) throw new NotFoundError("task", parsed.taskId);
    const ref = { projectId: found.projectId, taskId: parsed.taskId };
    const existing = (await readTaskCheckpoints(ctx, ref, opts?.signal)).find(
      (checkpoint) => checkpoint.stepIndex === parsed.stepIndex,
    );
    const checkpoint = buildCheckpoint(parsed, ctx.deps, existing, opts?.actor);
    await writeCheckpoints(ctx, { projectId: found.projectId, checkpoints: [checkpoint] }, opts?.signal);
    return checkpoint;
  });
}
