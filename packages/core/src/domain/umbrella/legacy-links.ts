/**
 * Pre-cutoff heuristic parent-child inference, shared by the legacy umbrella index and the
 * hierarchy inventory so both read the same links with the same provenance.
 */
import { extractTaskMentions } from "../mentions";
import type { AgentRunChild } from "../run-profile";
import type { AgentRun } from "../t3";
import { formatTaskCode, parseTaskCode, taskCode } from "../ticket-codes";
import type { Project, Task } from "../types";
import { hasExplicitUmbrellaMarker } from "./visibility";

export type LegacyHierarchyProvenance =
  | "run_child"
  | "run_parent_task"
  | "run_waiting_for"
  | "checklist_mention"
  | "description_mention"
  | "reverse_dependency";

export type RecordLink = (parentId: string, childId: string, source: LegacyHierarchyProvenance) => void;

export interface LegacyLinkInput {
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly runs?: readonly AgentRun[] | undefined;
  readonly runChildren?: readonly AgentRunChild[] | undefined;
}

export interface LegacyLinks {
  readonly tasks: readonly Task[];
  readonly taskById: ReadonlyMap<string, Task>;
  readonly taskByCode: ReadonlyMap<string, Task>;
  readonly recordedChildrenByParent: Map<string, Set<string>>;
  readonly checklistChildrenByParent: Map<string, Set<string>>;
  readonly knownParentsByChild: Map<string, Set<string>>;
  readonly record: RecordLink;
}

function normalizedTaskCode(task: Task, projectById: ReadonlyMap<string, Project>): string | undefined {
  const raw = taskCode(task, projectById.get(task.projectId));
  if (!raw) return undefined;
  const parsed = parseTaskCode(raw);
  return parsed ? formatTaskCode(parsed.key, parsed.number) : undefined;
}

function indexTasksByCode(input: LegacyLinkInput): Map<string, Task> {
  const projectById = new Map(input.projects.map((p) => [p.id, p]));
  const taskByCode = new Map<string, Task>();
  for (const task of input.tasks) {
    const code = normalizedTaskCode(task, projectById);
    if (code) {
      taskByCode.set(code, task);
    }
  }
  return taskByCode;
}

export function addEdge(map: Map<string, Set<string>>, from: string, to: string): void {
  if (from === to) return;
  let set = map.get(from);
  if (!set) {
    set = new Set<string>();
    map.set(from, set);
  }
  set.add(to);
}

function sharesElement(a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined): boolean {
  if (!a || !b || a.size === 0 || b.size === 0) return false;
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

function addRecordedLink(
  links: LegacyLinks,
  parentId: string,
  childId: string,
  source: LegacyHierarchyProvenance,
): void {
  if (!links.taskById.has(parentId) || !links.taskById.has(childId)) return;
  addEdge(links.recordedChildrenByParent, parentId, childId);
  addEdge(links.knownParentsByChild, childId, parentId);
  links.record(parentId, childId, source);
}

function collectRunLinks(links: LegacyLinks, input: LegacyLinkInput): void {
  for (const row of input.runChildren ?? []) {
    addRecordedLink(links, row.parentTaskId, row.childTaskId, "run_child");
  }
  for (const run of input.runs ?? []) {
    if (run.parentTaskId) addRecordedLink(links, run.parentTaskId, run.taskId, "run_parent_task");
    if (run.waitingForTaskId) addRecordedLink(links, run.taskId, run.waitingForTaskId, "run_waiting_for");
  }
}

/** Other tasks mentioned in `text` that are neither `task`'s dependencies nor its known parents. */
function mentionedChildren(links: LegacyLinks, task: Task, text: string): string[] {
  const ownDependencies = new Set(task.dependsOn ?? []);
  const parents = links.knownParentsByChild.get(task.id);
  return extractTaskMentions(text).flatMap((mention) => {
    const target = links.taskByCode.get(mention.code);
    if (!target || target.id === task.id) return [];
    if (ownDependencies.has(target.id) || parents?.has(target.id)) return [];
    return [target.id];
  });
}

function collectChecklistLinks(links: LegacyLinks, task: Task): void {
  for (const item of task.checklist ?? []) {
    for (const childId of mentionedChildren(links, task, item.text)) {
      addEdge(links.checklistChildrenByParent, task.id, childId);
      addEdge(links.knownParentsByChild, childId, task.id);
      links.record(task.id, childId, "checklist_mention");
    }
  }
}

/** Collects run and checklist links, the two sources that make a task a candidate umbrella. */
export function collectLegacyLinks(input: LegacyLinkInput, record: RecordLink): LegacyLinks {
  const links: LegacyLinks = {
    tasks: input.tasks,
    taskById: new Map(input.tasks.map((t) => [t.id, t])),
    taskByCode: indexTasksByCode(input),
    recordedChildrenByParent: new Map(),
    checklistChildrenByParent: new Map(),
    knownParentsByChild: new Map(),
    record,
  };
  collectRunLinks(links, input);
  for (const task of input.tasks) {
    collectChecklistLinks(links, task);
  }
  return links;
}

function dependsOnParentOnly(links: LegacyLinks, parent: Task, candidate: Task): boolean {
  if (candidate.id === parent.id) return false;
  if (!(candidate.dependsOn ?? []).includes(parent.id)) return false;
  const parentsOfParent = links.knownParentsByChild.get(parent.id);
  if (parentsOfParent?.has(candidate.id)) return false;
  // Sibling tasks under the same umbrella may depend on each other without making the earlier
  // sibling an umbrella over the later sibling.
  return !sharesElement(parentsOfParent, links.knownParentsByChild.get(candidate.id));
}

function isCandidateUmbrella(links: LegacyLinks, task: Task): boolean {
  return (
    links.recordedChildrenByParent.has(task.id) ||
    links.checklistChildrenByParent.has(task.id) ||
    hasExplicitUmbrellaMarker(task)
  );
}

/**
 * For a candidate umbrella, records its description-mention and reverse-dependency links and
 * returns every inferred child id; returns an empty list for any other task.
 */
export function collectUmbrellaChildIds(links: LegacyLinks, parent: Task): string[] {
  if (!isCandidateUmbrella(links, parent)) return [];
  const childIds = new Set<string>([
    ...(links.recordedChildrenByParent.get(parent.id) ?? []),
    ...(links.checklistChildrenByParent.get(parent.id) ?? []),
  ]);
  for (const childId of mentionedChildren(links, parent, parent.description)) {
    childIds.add(childId);
    links.record(parent.id, childId, "description_mention");
  }
  for (const candidate of links.tasks) {
    if (!dependsOnParentOnly(links, parent, candidate)) continue;
    childIds.add(candidate.id);
    links.record(parent.id, candidate.id, "reverse_dependency");
  }
  return [...childIds];
}
