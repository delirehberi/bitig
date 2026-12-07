import { assertHierarchyMutationAllowed } from "../../t3/service";
import { applyDecisions } from "./confirm-preview";
import { createActiveQueue, createUmbrella } from "./confirm-writes";
import { decorateEntries } from "./entry-views";
import { queuedLanes, type QueuedLane } from "./lanes";
import { loadPlanContext } from "./plan-context";
import { assemblePlan, parseExplicitCodes } from "./planning";
import { rollBackConfirm, type ConfirmWrites } from "./rollback";
import {
  WorkQueueNothingToQueueError,
  type ConfirmWorkQueueInput,
  type WorkQueueConfirmResult,
  type WorkQueueServiceDeps,
  type WorkQueueUmbrellaView,
} from "./types";

/** A lane gets a queue umbrella task from this many queued tasks. */
const QUEUE_UMBRELLA_MIN_TASKS = 2;

async function assertLanesReparentable(deps: WorkQueueServiceDeps, lanes: readonly QueuedLane[]) {
  for (const lane of lanes) {
    for (const { task } of lane.tasks) {
      await assertHierarchyMutationAllowed(deps.t3, { action: "reparent", taskId: task.id });
    }
  }
}

/**
 * Confirms a queue. The plan is rebuilt here from the listed codes: nothing
 * the client says about classification, lanes or selections is used.
 *
 * Order of writes: approvals and manual profiles, then one umbrella per lane
 * with two or more queued tasks (and `parentId` on its tasks), then the queue
 * and its entries. Tasks that are already queued or running are never queued
 * again; the store's unique index backs that up under concurrency.
 */
export async function confirmWorkQueue(
  deps: WorkQueueServiceDeps,
  input: ConfirmWorkQueueInput,
): Promise<WorkQueueConfirmResult> {
  const { actor } = input;
  const { approved, finalCodes } = await applyDecisions(deps, input);
  const context = await loadPlanContext(deps);
  const plan = await assemblePlan(deps, context, parseExplicitCodes(finalCodes, context.projectRefs));
  const lanes = queuedLanes(context, plan);
  if (lanes.length === 0) throw new WorkQueueNothingToQueueError(plan);

  const umbrellaLanes = lanes.filter((lane) => lane.tasks.length >= QUEUE_UMBRELLA_MIN_TASKS);
  await assertLanesReparentable(deps, umbrellaLanes);

  const writes: ConfirmWrites = { umbrellaIds: [], attachedTaskIds: [], entryIds: [] };
  const umbrellas: WorkQueueUmbrellaView[] = [];
  try {
    for (const lane of umbrellaLanes) {
      umbrellas.push(await createUmbrella(deps, lane, { context, actor, writes }));
    }
    const { queue, entries } = await createActiveQueue(deps, {
      prompt: input.prompt,
      actor,
      lanes,
      umbrellas,
      writes,
    });
    return {
      queue: { ...queue, entries: await decorateEntries(deps, entries) },
      umbrellas,
      approved,
      plan,
    };
  } catch (error: unknown) {
    await rollBackConfirm(deps, writes, actor);
    throw error;
  }
}
