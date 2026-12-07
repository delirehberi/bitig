/**
 * Checkpoint tools: save progress on a task and resume from it.
 */
import {
  NotFoundError,
  SaveCheckpointInputSchema,
  buildExecutionContext,
  checkpointMilestone,
  resolveTaskRef,
  type OperationOptions,
  type Task,
} from "@bitig/core";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolContext } from "./context";
import { TASK_REF } from "./schemas";

function registerSaveCheckpoint(context: ToolContext): void {
  const { server, storage, options } = context;
  server.registerTool(
    "save_checkpoint",
    {
      description:
        "Save where you are on a task so work can resume after an interruption. One checkpoint per stepIndex: saving a step again overwrites it. It records progress only and never changes the task's status, approval or needsHuman state. Replies with a short confirmation, not the stored snapshot.",
      annotations: { idempotentHint: true },
      inputSchema: {
        ...SaveCheckpointInputSchema.shape,
        taskId: TASK_REF,
      },
    },
    (args, extra) =>
      runTool(async () => {
        const opts: OperationOptions = { signal: extra.signal, actor: context.actorFor(extra) };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        const checkpoint = await storage.saveCheckpoint({ ...args, taskId }, opts);
        await options?.recordRunMilestones?.(taskId, [checkpointMilestone(checkpoint)]);
        return formatSuccessResult({
          success: true,
          taskId: args.taskId,
          checkpointId: checkpoint.id,
          stepIndex: checkpoint.stepIndex,
          status: checkpoint.status,
        });
      }),
  );
}

function registerResumeFromCheckpoint(context: ToolContext): void {
  const { server, storage } = context;
  server.registerTool(
    "resume_from_checkpoint",
    {
      description:
        "Get what you need to continue a task: its goal, checklist, current approval/needsHuman/dependency gates, a bounded recent history of earlier steps, and the checkpoint to resume from (the latest step, or the given stepIndex). Gates come from live task state, not from the saved snapshot, so check them before acting: you may not start work a person has not approved or that is blocked.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        taskId: TASK_REF,
        stepIndex: SaveCheckpointInputSchema.shape.stepIndex
          .optional()
          .describe("Resume from this step instead of the latest"),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const id = await resolveTaskRef(storage, args.taskId, opts);
        const task = await storage.getTask(id, opts);
        if (task === null) throw new NotFoundError("task", args.taskId);
        const [checkpoints, dependencies] = await Promise.all([
          storage.getCheckpoints(id, opts),
          Promise.all((task.dependsOn ?? []).map((dependencyId) => storage.getTask(dependencyId, opts))),
        ]);
        const executionContext = buildExecutionContext(
          task,
          checkpoints,
          dependencies.filter((dependency): dependency is Task => dependency !== null),
          args.stepIndex,
        );
        const { code } = await context.withCode(task, opts);
        return formatSuccessResult({ ...executionContext, task: { ...executionContext.task, code } });
      }),
  );
}

export function registerCheckpointTools(context: ToolContext): void {
  registerSaveCheckpoint(context);
  registerResumeFromCheckpoint(context);
}
