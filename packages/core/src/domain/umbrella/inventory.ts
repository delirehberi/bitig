/** Legacy Inferred Hierarchy Inventory & Human-Confirmed Import (#BIT-195). */
import { z } from "zod";
import { DEFAULT_HIERARCHY_MODE } from "../constants";
import { compareTasks } from "../entities";
import { IdSchema } from "../schemas";
import { taskCode } from "../ticket-codes";
import type { HierarchyMode, Project, Task, TaskStatus } from "../types";
import {
  addEdge,
  collectLegacyLinks,
  collectUmbrellaChildIds,
  type LegacyHierarchyProvenance,
  type LegacyLinkInput,
} from "./legacy-links";

export type LegacyHierarchyConflictReason =
  | "multiple_parents"
  | "cross_project"
  | "cycle"
  | "parent_dependency"
  | "already_parented";

export interface LegacyHierarchyCandidate {
  readonly childTaskId: string;
  readonly childCode?: string | undefined;
  readonly childTitle: string;
  readonly childProjectId: string;
  readonly childStatus: TaskStatus;
  readonly currentParentId?: string | undefined;
  readonly currentParentCode?: string | undefined;
  readonly proposedParentId: string;
  readonly proposedParentCode?: string | undefined;
  readonly proposedParentTitle: string;
  readonly proposedParentProjectId: string;
  readonly provenance: readonly LegacyHierarchyProvenance[];
  readonly alternateParentIds?: readonly string[] | undefined;
  readonly conflicts: readonly LegacyHierarchyConflictReason[];
  readonly importable: boolean;
}

export interface LegacyHierarchyInventoryResponse {
  readonly hierarchyMode: HierarchyMode;
  readonly totalTasks: number;
  readonly alreadyParentedCount: number;
  readonly candidates: readonly LegacyHierarchyCandidate[];
}

const HierarchyImportPairSchema = z.strictObject({
  childTaskId: IdSchema,
  parentTaskId: IdSchema,
});

export const ImportHierarchyInputSchema = z.strictObject({
  edges: z.array(HierarchyImportPairSchema).min(1).max(500),
});

export type ImportHierarchyInput = z.input<typeof ImportHierarchyInputSchema>;

export interface ImportedHierarchyEdge {
  readonly childTaskId: string;
  readonly parentTaskId: string;
  readonly childCode?: string | undefined;
  readonly parentCode?: string | undefined;
}

export interface RejectedHierarchyEdge {
  readonly childTaskId: string;
  readonly parentTaskId: string;
  readonly reason: string;
}

export interface ImportHierarchyResponse {
  readonly imported: readonly ImportedHierarchyEdge[];
  readonly rejected: readonly RejectedHierarchyEdge[];
}
type EdgeProvenance = Map<string, Set<LegacyHierarchyProvenance>>;

interface CandidateContext {
  readonly taskById: ReadonlyMap<string, Task>;
  readonly projectById: ReadonlyMap<string, Project>;
  readonly proposedParentsByChild: ReadonlyMap<string, ReadonlySet<string>>;
  readonly explicitParentById: ReadonlyMap<string, string | undefined>;
}

function createsExplicitCycle(
  childId: string,
  parentId: string,
  explicitParentById: ReadonlyMap<string, string | undefined>,
): boolean {
  if (childId === parentId) return true;
  const visited = new Set<string>([childId]);
  let cursor: string | undefined = parentId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = explicitParentById.get(cursor);
  }
  return false;
}

function inferredEdges(input: LegacyLinkInput): EdgeProvenance {
  const edges: EdgeProvenance = new Map();
  const links = collectLegacyLinks(input, (parentId, childId, source) => {
    if (parentId === childId) return;
    const key = `${parentId}\n${childId}`;
    edges.set(key, (edges.get(key) ?? new Set<LegacyHierarchyProvenance>()).add(source));
  });
  for (const parent of input.tasks) {
    collectUmbrellaChildIds(links, parent);
  }
  return edges;
}

function edgeIds(key: string): { parentId: string; childId: string } {
  const [parentId = "", childId = ""] = key.split("\n");
  return { parentId, childId };
}

/** Proposed parents per child, to detect multiple_parents and reciprocal cycles. */
function proposedParents(edges: EdgeProvenance): Map<string, Set<string>> {
  const byChild = new Map<string, Set<string>>();
  for (const key of edges.keys()) {
    const { parentId, childId } = edgeIds(key);
    addEdge(byChild, childId, parentId);
  }
  return byChild;
}

function conflictReasons(
  context: CandidateContext,
  child: Task,
  parent: Task,
  alternates: readonly string[],
): LegacyHierarchyConflictReason[] {
  const isCycle =
    Boolean(context.proposedParentsByChild.get(parent.id)?.has(child.id)) ||
    createsExplicitCycle(child.id, parent.id, context.explicitParentById);
  const checks: readonly (readonly [LegacyHierarchyConflictReason, boolean])[] = [
    ["multiple_parents", alternates.length > 0],
    ["cross_project", child.projectId !== parent.projectId],
    ["cycle", isCycle],
    ["parent_dependency", (child.dependsOn ?? []).includes(parent.id)],
    ["already_parented", child.parentId !== undefined],
  ];
  return checks.flatMap(([reason, applies]) => (applies ? [reason] : []));
}

const HARD_CONFLICTS: ReadonlySet<LegacyHierarchyConflictReason> = new Set([
  "cross_project",
  "cycle",
  "already_parented",
]);

function codeOf(context: CandidateContext, task: Task | undefined): string | undefined {
  return task ? taskCode(task, context.projectById.get(task.projectId)) : undefined;
}

function currentParentFields(
  context: CandidateContext,
  child: Task,
): Pick<LegacyHierarchyCandidate, "currentParentId" | "currentParentCode"> {
  if (!child.parentId) return {};
  const code = codeOf(context, context.taskById.get(child.parentId));
  return { currentParentId: child.parentId, ...(code ? { currentParentCode: code } : {}) };
}

function buildCandidate(
  context: CandidateContext,
  { child, parent }: { child: Task; parent: Task },
  sources: ReadonlySet<LegacyHierarchyProvenance>,
): LegacyHierarchyCandidate {
  const proposed = context.proposedParentsByChild.get(child.id) ?? new Set<string>();
  const alternates = [...proposed].filter((id) => id !== parent.id);
  const conflicts = conflictReasons(context, child, parent, alternates);
  const childCode = codeOf(context, child);
  const proposedParentCode = codeOf(context, parent);
  return {
    childTaskId: child.id,
    ...(childCode ? { childCode } : {}),
    childTitle: child.title,
    childProjectId: child.projectId,
    childStatus: child.status,
    ...currentParentFields(context, child),
    proposedParentId: parent.id,
    ...(proposedParentCode ? { proposedParentCode } : {}),
    proposedParentTitle: parent.title,
    proposedParentProjectId: parent.projectId,
    provenance: [...sources],
    ...(alternates.length > 0 ? { alternateParentIds: alternates } : {}),
    conflicts,
    importable: !conflicts.some((reason) => HARD_CONFLICTS.has(reason)),
  };
}

function inProjectScope(projectId: string | undefined, child: Task, parent: Task): boolean {
  return !projectId || child.projectId === projectId || parent.projectId === projectId;
}

function buildCandidates(
  context: CandidateContext,
  edges: EdgeProvenance,
  projectId: string | undefined,
): LegacyHierarchyCandidate[] {
  const candidates = [...edges].flatMap(([key, sources]) => {
    const { parentId, childId } = edgeIds(key);
    const child = context.taskById.get(childId);
    const parent = context.taskById.get(parentId);
    if (!child || !parent || !inProjectScope(projectId, child, parent)) return [];
    return [buildCandidate(context, { child, parent }, sources)];
  });

  return candidates.sort((a, b) => {
    const childA = context.taskById.get(a.childTaskId);
    const childB = context.taskById.get(b.childTaskId);
    if (childA && childB && childA.id !== childB.id) {
      return compareTasks(childA, childB);
    }
    return a.proposedParentId.localeCompare(b.proposedParentId);
  });
}

/**
 * Produces a read-only inventory of legacy inferred parent-child relationships with full provenance
 * and conflict annotations so a person can explicitly review and confirm which edges to import
 * into `task.parentId`. Never mutates tasks or auto-promotes inferred links.
 */
export function buildLegacyHierarchyInventory(
  input: LegacyLinkInput & {
    readonly hierarchyMode?: HierarchyMode | undefined;
    readonly projectId?: string | undefined;
  },
): LegacyHierarchyInventoryResponse {
  const edges = inferredEdges(input);
  const context: CandidateContext = {
    taskById: new Map(input.tasks.map((t) => [t.id, t])),
    projectById: new Map(input.projects.map((p) => [p.id, p])),
    proposedParentsByChild: proposedParents(edges),
    explicitParentById: new Map(input.tasks.map((t) => [t.id, t.parentId])),
  };
  const scopedTasks = input.projectId
    ? input.tasks.filter((t) => t.projectId === input.projectId)
    : input.tasks;

  return {
    hierarchyMode: input.hierarchyMode ?? DEFAULT_HIERARCHY_MODE,
    totalTasks: scopedTasks.length,
    alreadyParentedCount: scopedTasks.filter((t) => Boolean(t.parentId)).length,
    candidates: buildCandidates(context, edges, input.projectId),
  };
}
