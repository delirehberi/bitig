/**
 * Work queue tools (#BIT-204): plan, queue and list work queues through host callbacks.
 */
import { MAX_WORK_QUEUE_ITEMS, WORK_QUEUE_PROMPT_MAX, ValidationError } from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolContext } from "./context";
import { TASK_REF } from "./schemas";

function workQueuesNotConfigured(tool: string, input: unknown): ValidationError {
  return new ValidationError(tool, [
    {
      code: "custom",
      path: ["workQueue"],
      message: "Work queues are not configured on this server",
      input,
    },
  ]);
}

function registerPlanWorkQueue({ server, options }: ToolContext): void {
  server.registerTool(
    "plan_work_queue",
    {
      description:
        "Preview how a free-text prompt (or explicit ticket code list) would be parsed and planned into a work queue across projects, lanes, waves and run selections. Makes no writes (does not route or save task profiles, and does not approve or queue tasks). Tasks still pending approval show with classification 'needs_approval' and queueable: false.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        prompt: z
          .string()
          .trim()
          .min(1)
          .max(WORK_QUEUE_PROMPT_MAX)
          .describe("Free-text prompt to parse and plan, e.g. 'Start BIT-92 to BIT-102, WOR-1 and KMZ-3'"),
        items: z
          .array(TASK_REF)
          .min(1)
          .max(MAX_WORK_QUEUE_ITEMS)
          .optional()
          .describe("Optional explicit ticket codes; when given the prompt is not parsed again"),
      },
    },
    (args) =>
      runTool(async () => {
        if (!options?.planWorkQueue) throw workQueuesNotConfigured("plan_work_queue", args.prompt);
        return formatSuccessResult(
          await options.planWorkQueue({
            prompt: args.prompt,
            ...(args.items !== undefined ? { items: args.items } : {}),
          }),
        );
      }),
  );
}

function registerQueueTasks({ server, options }: ToolContext): void {
  server.registerTool(
    "queue_tasks",
    {
      description:
        "Queue the listed tasks as a work queue, from ticket codes (e.g. BIT-92) you plan or choose. The worker rebuilds the plan from these codes. Agents cannot approve tasks: tasks still pending approval are left out of the queue and show as 'needs_approval' in the returned plan, and a person must approve them in Bitig. Returns { queued: false, reason: 'nothing_to_queue', plan } when no listed task can be queued.",
      inputSchema: {
        prompt: z
          .string()
          .trim()
          .min(1)
          .max(WORK_QUEUE_PROMPT_MAX)
          .describe("The text the queue was planned from; stored on the queue"),
        items: z
          .array(TASK_REF)
          .min(1)
          .max(MAX_WORK_QUEUE_ITEMS)
          .describe("Ticket codes to queue in order, e.g. ['BIT-92', 'BIT-93']"),
      },
    },
    (args) =>
      runTool(async () => {
        if (!options?.queueWorkTasks) throw workQueuesNotConfigured("queue_tasks", args.items);
        return formatSuccessResult(await options.queueWorkTasks({ prompt: args.prompt, items: args.items }));
      }),
  );
}

function registerListWorkQueues({ server, options }: ToolContext): void {
  server.registerTool(
    "list_work_queues",
    {
      description:
        "List work queues with their entries (position, lane, status, task code and title). Returns open queues only unless includeClosed is true.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        includeClosed: z.boolean().optional().describe("Also list finished and cancelled queues"),
      },
    },
    (args) =>
      runTool(async () => {
        const includeClosed = args.includeClosed ?? false;
        if (!options?.listWorkQueues) throw workQueuesNotConfigured("list_work_queues", includeClosed);
        return formatSuccessResult(await options.listWorkQueues({ includeClosed }));
      }),
  );
}

export function registerWorkQueueTools(context: ToolContext): void {
  registerPlanWorkQueue(context);
  registerQueueTasks(context);
  registerListWorkQueues(context);
}
