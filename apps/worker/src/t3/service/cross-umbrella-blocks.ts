/**
 * Resolve cross-umbrella dependency blocks and warnings from agent-run git watermarks (#BIT-335).
 */
import {
  blockingTasksWithSync,
  crossUmbrellaDependsWarning,
  isCrossUmbrellaBranchDependency,
  isTaskFinished,
  type OperationOptions,
  type Task,
  type UmbrellaSyncFact,
  withTaskCodes,
} from "@bitig/core";
import type { T3ServiceDeps } from "./deps";

export interface CrossUmbrellaDependsWarningItem {
  readonly dependencyCode: string;
  readonly dependencyUmbrellaCode: string;
  readonly dependentUmbrellaCode: string;
  readonly message: string;
}

function factFromRun(
  umbrellaTaskId: string,
  run:
    | {
        branch?: string | null | undefined;
        mergedToBaseAt?: string | null | undefined;
        syncedFromBaseAt?: string | null | undefined;
      }
    | undefined,
): UmbrellaSyncFact {
  return {
    umbrellaTaskId,
    hasSeparateBranch: Boolean(run?.branch?.trim()),
    ...(run?.mergedToBaseAt ? { mergedToBaseAt: run.mergedToBaseAt } : {}),
    ...(run?.syncedFromBaseAt ? { syncedFromBaseAt: run.syncedFromBaseAt } : {}),
  };
}

async function loadUmbrellaFacts(
  deps: T3ServiceDeps,
  umbrellaIds: ReadonlySet<string>,
): Promise<{
  facts: Map<string, UmbrellaSyncFact>;
  finishedAt: Map<string, string>;
}> {
  const facts = new Map<string, UmbrellaSyncFact>();
  const finishedAt = new Map<string, string>();
  await Promise.all(
    [...umbrellaIds].map(async (umbrellaId) => {
      const [run, task] = await Promise.all([
        deps.store.getAgentRunByTaskId(umbrellaId),
        deps.storage.getTask(umbrellaId),
      ]);
      facts.set(umbrellaId, factFromRun(umbrellaId, run));
      if (task && isTaskFinished(task)) finishedAt.set(umbrellaId, task.updatedAt);
    }),
  );
  return { facts, finishedAt };
}

/** Finished cross-umbrella deps whose code is not yet in the dependent umbrella's branch. */
export async function resolveCrossUmbrellaBlocks(
  deps: T3ServiceDeps,
  task: Pick<Task, "id" | "parentId" | "dependsOn">,
  opts?: OperationOptions,
): Promise<{ code: string; reason: "done_not_in_branch" }[]> {
  const ids = task.dependsOn ?? [];
  if (ids.length === 0 || !task.parentId) return [];
  const loaded = await Promise.all(ids.map((id) => deps.storage.getTask(id, opts)));
  const byId = new Map(loaded.filter((t): t is Task => t !== null).map((t) => [t.id, t]));
  const umbrellaIds = new Set<string>([task.parentId]);
  for (const dep of byId.values()) if (dep.parentId) umbrellaIds.add(dep.parentId);
  const { facts, finishedAt } = await loadUmbrellaFacts(deps, umbrellaIds);
  const blockers = blockingTasksWithSync(task, byId, facts, finishedAt).filter(
    (blocker) => blocker.reason === "done_not_in_branch",
  );
  if (blockers.length === 0) return [];
  const projects = await deps.storage.getProjects(opts);
  const coded = withTaskCodes(
    blockers.map((b) => b.task),
    projects,
  );
  return coded.map((t) => ({ code: t.code ?? t.id, reason: "done_not_in_branch" as const }));
}

interface WarningForDependencyInput {
  readonly deps: T3ServiceDeps;
  readonly dependent: Pick<Task, "parentId">;
  readonly dependentUmbrella: Task;
  readonly dependency: Task;
  readonly facts: Map<string, UmbrellaSyncFact>;
  readonly opts?: OperationOptions | undefined;
}

async function codesForWarning(
  deps: T3ServiceDeps,
  tasks: readonly [Task, Task, Task],
  opts?: OperationOptions,
): Promise<{ dependencyCode: string; dependencyUmbrellaCode: string; dependentUmbrellaCode: string }> {
  const projects = await deps.storage.getProjects(opts);
  const coded = withTaskCodes([...tasks], projects);
  return {
    dependencyCode: coded[0]?.code ?? tasks[0].id,
    dependencyUmbrellaCode: coded[1]?.code ?? tasks[1].id,
    dependentUmbrellaCode: coded[2]?.code ?? tasks[2].id,
  };
}

async function warningForDependency(
  input: WarningForDependencyInput,
): Promise<CrossUmbrellaDependsWarningItem | undefined> {
  const { deps, dependent, dependentUmbrella, dependency, facts, opts } = input;
  if (!dependency.parentId || dependency.parentId === dependent.parentId) return undefined;
  const dependencyUmbrella = await deps.storage.getTask(dependency.parentId, opts);
  if (!dependencyUmbrella) return undefined;
  const depRun = await deps.store.getAgentRunByTaskId(dependency.parentId);
  facts.set(dependency.parentId, factFromRun(dependency.parentId, depRun));
  if (!isCrossUmbrellaBranchDependency(dependent, dependency, facts)) return undefined;
  const codes = await codesForWarning(deps, [dependency, dependencyUmbrella, dependentUmbrella], opts);
  return { ...codes, message: crossUmbrellaDependsWarning(codes) };
}

/** Detect cross-umbrella dependsOn links for add_task / update_task warnings. */
export async function detectCrossUmbrellaDepends(
  deps: T3ServiceDeps,
  dependent: Pick<Task, "id" | "parentId">,
  dependencyIds: readonly string[],
  opts?: OperationOptions,
): Promise<CrossUmbrellaDependsWarningItem[]> {
  if (!dependent.parentId || dependencyIds.length === 0) return [];
  const dependentUmbrella = await deps.storage.getTask(dependent.parentId, opts);
  if (!dependentUmbrella) return [];
  const ownRun = await deps.store.getAgentRunByTaskId(dependent.parentId);
  const facts = new Map([[dependent.parentId, factFromRun(dependent.parentId, ownRun)]]);
  const results: CrossUmbrellaDependsWarningItem[] = [];
  for (const dependencyId of dependencyIds) {
    const dependency = await deps.storage.getTask(dependencyId, opts);
    if (!dependency) continue;
    const warning = await warningForDependency({ deps, dependent, dependentUmbrella, dependency, facts, opts });
    if (warning) results.push(warning);
  }
  return results;
}
