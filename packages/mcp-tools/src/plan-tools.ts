/** The run plan tools: a task's checklist is its run plan (#BIT-284). */
import {
  CommentBodySchema,
  NotFoundError,
  PlanStepStatusSchema,
  PlanStepsSchema,
  ValidationError,
  planMilestones,
  resolveTaskRef,
  setChecklistItemStatus,
  type OperationOptions,
  type StorageProvider,
  type Task,
  type TaskWithCode,
} from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatErrorResult, formatSuccessResult } from "./errors";
import type { McpExtraLike } from "./actor";
import type { RecordRunMilestones } from "./run-tools";

export interface PlanToolsContext {
  readonly server: McpServer;
  readonly storage: StorageProvider;
  readonly taskRef: z.ZodString;
  readonly resolveActor: (extra: McpExtraLike) => string;
  readonly withCode: (task: Task, opts: OperationOptions) => Promise<TaskWithCode>;
  readonly recordRunMilestones: RecordRunMilestones | undefined;
}

export function registerPlanTools(context: PlanToolsContext): void {
  registerSetPlan(context);
  registerSetPlanStep(context);
}

function registerSetPlan({
  server,
  storage,
  taskRef,
  resolveActor,
  withCode,
  recordRunMilestones,
}: PlanToolsContext): void {
  server.registerTool(
    "set_plan",
    {
      description:
        "Write the run plan as the task's checklist, one unchecked step per entry, in order. Only an empty checklist can be written: a checklist that already has steps, from a person or an earlier run, is never replaced. Work against those steps, and ask a person before changing them.",
      inputSchema: {
        task: taskRef,
        steps: PlanStepsSchema.describe("Plan steps in order, one short sentence each"),
      },
    },
    async (args, extra) => {
      try {
        const opts: OperationOptions = { signal: extra.signal, actor: resolveActor(extra) };
        const id = await resolveTaskRef(storage, args.task, opts);
        const task = await storage.getTask(id, opts);
        if (!task) throw new NotFoundError("task", args.task);
        const existing = task.checklist?.length ?? 0;
        if (existing > 0) {
          throw new ValidationError("set_plan", [
            {
              code: "custom",
              path: ["checklist"],
              input: existing,
              message: `the checklist already has ${String(existing)} steps; work against them and do not replace them`,
            },
          ]);
        }
        const updated = await storage.updateTask(
          id,
          { checklist: args.steps.map((text) => ({ text, done: false })) },
          opts,
        );
        await recordRunMilestones?.(id, planMilestones(task.checklist, updated.checklist));
        return formatSuccessResult(await withCode(updated, opts));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );
}

function registerSetPlanStep(context: PlanToolsContext): void {
  const { server, storage, taskRef, resolveActor, withCode, recordRunMilestones } = context;
  server.registerTool(
    "set_plan_step",
    {
      description:
        "Set one step of the task's checklist (the run plan) to todo, doing, done or skipped without resending the list. index is the 1-based position in the checklist. doing stamps the start time; done and skipped stamp the finish time. skipped is stored as a finished step, so pass a note saying why; a note is saved as an agent comment on the task.",
      inputSchema: {
        task: taskRef,
        index: z.number().int().min(1).describe("1-based position of the step in the checklist"),
        status: PlanStepStatusSchema,
        note: CommentBodySchema.optional().describe("Saved as a comment on the task, e.g. why a step was skipped"),
      },
    },
    async (args, extra) => {
      try {
        const actor = resolveActor(extra);
        const opts: OperationOptions = { signal: extra.signal, actor };
        const id = await resolveTaskRef(storage, args.task, opts);
        const task = await storage.getTask(id, opts);
        if (!task) throw new NotFoundError("task", args.task);
        const checklist = setChecklistItemStatus(
          task.checklist ?? [],
          args.index - 1,
          args.status,
          new Date().toISOString(),
        );
        const updated = await storage.updateTask(id, { checklist }, opts);
        const skipped = args.status === "skipped" ? { index: args.index - 1, note: args.note } : undefined;
        await recordRunMilestones?.(id, planMilestones(task.checklist, updated.checklist, skipped));
        if (args.note !== undefined) {
          await storage.addComment(
            {
              taskId: id,
              body: `Step ${String(args.index)} is ${args.status}: ${args.note}`,
              authorType: "agent",
            },
            opts,
          );
        }
        return formatSuccessResult(await withCode(updated, opts));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );
}
