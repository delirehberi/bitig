import { D1WorkQueueStore } from "@bitig/storage-d1";
import {
  WorkQueueNothingToQueueError,
  confirmWorkQueue,
  listWorkQueues,
  planWorkQueuePrompt,
} from "../../work-queue/service";
import {
  personQueueContext,
  requireOrganisation,
  requireRole,
  type McpRequest,
  type ToolHooks,
} from "./context";

/** `queue_tasks` result reason when no listed task can be queued (#BIT-204). */
const NOTHING_TO_QUEUE_REASON = "nothing_to_queue";

type WorkQueueHooks = Pick<ToolHooks, "planWorkQueue" | "queueWorkTasks" | "listWorkQueues">;

export function workQueueHooks(request: McpRequest): WorkQueueHooks {
  const { c, t3Deps } = request;
  return {
    planWorkQueue: async (input) => {
      requireRole(c, "viewer", "to plan a work queue");
      const { deps, actor } = personQueueContext(request, "to plan a work queue");
      // `route: false` guarantees `plan_work_queue` makes no writes (#BIT-204).
      return await planWorkQueuePrompt(deps, {
        prompt: input.prompt,
        ...(input.items !== undefined ? { items: input.items } : {}),
        route: false,
        actor,
        signal: c.req.raw.signal,
      });
    },
    queueWorkTasks: async (input) => {
      requireRole(c, "editor", "to queue tasks");
      const { deps, actor } = personQueueContext(request, "to queue tasks");
      // Approvals are never passed: over MCP, tasks pending approval stay out of the queue (#BIT-204).
      try {
        const result = await confirmWorkQueue(deps, {
          prompt: input.prompt,
          items: input.items,
          approvals: [],
          overrides: [],
          actor,
        });
        return { queued: true, ...result };
      } catch (error: unknown) {
        if (error instanceof WorkQueueNothingToQueueError) {
          return { queued: false, reason: NOTHING_TO_QUEUE_REASON, message: error.message, plan: error.plan };
        }
        throw error;
      }
    },
    listWorkQueues: async (input) => {
      requireRole(c, "viewer", "to list work queues");
      const orgId = requireOrganisation(c, "Forbidden: an organisation is required to list work queues");
      return await listWorkQueues(
        { t3: t3Deps, queueStore: new D1WorkQueueStore(c.env.DB, orgId) },
        { includeClosed: input.includeClosed },
      );
    },
  };
}
