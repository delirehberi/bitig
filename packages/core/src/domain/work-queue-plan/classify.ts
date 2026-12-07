import type { WorkQueueItem } from "../work-queue-parse";
import type {
  WorkQueueClassification,
  WorkQueuePlanInput,
  WorkQueuePlanItem,
  WorkQueuePlanTask,
} from "./model";

export interface TaskLookup {
  readonly resolve: (reference: string) => WorkQueuePlanTask | undefined;
  readonly label: (reference: string) => string;
  /** Upper-cased codes the prompt listed. */
  readonly listed: ReadonlySet<string>;
}

interface Classification {
  readonly classification: WorkQueueClassification;
  readonly related?: readonly string[] | undefined;
}

interface ClassifyContext {
  readonly lookup: TaskLookup;
  readonly tasksByCode: ReadonlyMap<string, WorkQueuePlanTask>;
  readonly connected: ReadonlySet<string>;
  readonly active: ReadonlySet<string>;
  readonly queued: ReadonlySet<string>;
  readonly parents: ReadonlySet<string>;
}

function itemCode(item: WorkQueueItem): string {
  return `${item.key.toUpperCase()}-${String(item.number)}`;
}

export function isFinishedPlanTask(task: WorkQueuePlanTask): boolean {
  return task.status === "done" || task.status === "archived";
}

export function createTaskLookup(input: WorkQueuePlanInput): TaskLookup {
  const tasksById = new Map(input.tasks.map((task) => [task.id, task]));
  const tasksByCode = new Map(input.tasks.map((task) => [task.code.toUpperCase(), task]));
  const resolve = (reference: string): WorkQueuePlanTask | undefined =>
    tasksById.get(reference) ?? tasksByCode.get(reference.toUpperCase());
  return {
    resolve,
    label: (reference) => resolve(reference)?.code ?? reference,
    listed: new Set(input.items.map(itemCode)),
  };
}

/** A listed parent folds its child into itself; an unlisted one holds the child back. */
function classifyChild(lookup: TaskLookup, parentId: string): Classification {
  const parent = lookup.resolve(parentId);
  const folded = parent !== undefined && lookup.listed.has(parent.code.toUpperCase());
  return { classification: folded ? "folded" : "unlisted_parent", related: [lookup.label(parentId)] };
}

/** Why a task that is already under way or finished cannot be queued again. */
function startedClassification(
  context: ClassifyContext,
  task: WorkQueuePlanTask,
): WorkQueueClassification | undefined {
  if (isFinishedPlanTask(task)) return "done";
  if (task.status === "in_progress" || context.active.has(task.id)) return "already_running";
  return context.queued.has(task.id) ? "already_queued" : undefined;
}

function classifyTask(context: ClassifyContext, task: WorkQueuePlanTask): Classification {
  const started = startedClassification(context, task);
  if (started) return { classification: started };
  if (!context.connected.has(task.projectId)) return { classification: "project_not_connected" };
  if (task.needsHuman) return { classification: "needs_person", related: [task.needsHuman] };
  if (task.parentId) return classifyChild(context.lookup, task.parentId);
  return { classification: task.pendingApproval ? "needs_approval" : "ready" };
}

function classifyItem(context: ClassifyContext, item: WorkQueueItem): WorkQueuePlanItem {
  const code = itemCode(item);
  const task = context.tasksByCode.get(code);
  if (!task) return { item, code, classification: "not_found" };
  const { classification, related } = classifyTask(context, task);
  const isUmbrella =
    task.hasChildren === true || context.parents.has(task.id) || context.parents.has(task.code);
  return { item, code, task, classification, isUmbrella, ...(related ? { related } : {}) };
}

/** Classifies each listed item on its own, before dependencies between items are considered. */
export function classifyItems(input: WorkQueuePlanInput, lookup: TaskLookup): WorkQueuePlanItem[] {
  const context: ClassifyContext = {
    lookup,
    tasksByCode: new Map(input.tasks.map((task) => [task.code.toUpperCase(), task])),
    connected: new Set(input.projects.filter((p) => p.connected).map((p) => p.id)),
    active: new Set(input.activeTaskIds ?? []),
    queued: new Set(input.queuedTaskIds ?? []),
    parents: new Set(input.tasks.flatMap((task) => (task.parentId ? [task.parentId] : []))),
  };
  return input.items.map((item) => classifyItem(context, item));
}
