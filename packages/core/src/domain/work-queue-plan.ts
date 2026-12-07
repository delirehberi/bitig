import { classifyItems, createTaskLookup } from "./work-queue-plan/classify";
import { applyDependencies, buildDependencyGraph } from "./work-queue-plan/dependencies";
import { buildLanes } from "./work-queue-plan/lanes";
import type { WorkQueuePlan, WorkQueuePlanInput } from "./work-queue-plan/model";

export type {
  WorkQueueClassification,
  WorkQueuePlan,
  WorkQueuePlanInput,
  WorkQueuePlanProject,
  WorkQueuePlanTask,
  WorkQueueWaveSkip,
} from "./work-queue-plan/model";

export function planWorkQueue(input: WorkQueuePlanInput): WorkQueuePlan {
  const lookup = createTaskLookup(input);
  const classified = classifyItems(input, lookup);
  const graph = buildDependencyGraph(classified, lookup);
  const items = classified.map((entry) => applyDependencies(entry, graph, lookup));
  return { items, lanes: buildLanes(input.projects, items, { graph, lookup }) };
}
