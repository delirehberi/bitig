/**
 * Cross-umbrella dependency rules (#BIT-335): a child under umbrella A that depends on a child
 * under umbrella B is not truly unblocked when B's child is merely `done` — B's code lands in B's
 * branch (or base) and only reaches A's worktree after B is on base and A has synced from base.
 */
import { isTaskFinished } from "./dependencies";
import type { Task } from "./types";

/** Why a dependency still blocks after (or instead of) unfinished status. */
export type DependencyBlockReason = "unfinished" | "done_not_in_branch";

/** Sync facts Bitig knows about an umbrella's integration branch (#BIT-335). */
export interface UmbrellaSyncFact {
  readonly umbrellaTaskId: string;
  /** When this umbrella's changes are considered present on the base branch. */
  readonly mergedToBaseAt?: string | undefined;
  /** When this umbrella last successfully merged/rebased base into its branch. */
  readonly syncedFromBaseAt?: string | undefined;
  /** True when the umbrella has reported a distinct integration branch. */
  readonly hasSeparateBranch: boolean;
}

export interface DependencyBlockerInfo<T extends Pick<Task, "id" | "status" | "parentId">> {
  readonly task: T;
  readonly reason: DependencyBlockReason;
}

/** Immediate umbrella id for a child task (`parentId`), or undefined for a root/umbrella task. */
function taskUmbrellaId(task: Pick<Task, "parentId">): string | undefined {
  return task.parentId;
}

/**
 * Whether `dependent` waits on `dependency` across two different umbrellas that each have a
 * separate integration branch.
 */
export function isCrossUmbrellaBranchDependency(
  dependent: Pick<Task, "parentId">,
  dependency: Pick<Task, "parentId">,
  factsByUmbrella: ReadonlyMap<string, UmbrellaSyncFact>,
): boolean {
  const dependentUmbrella = taskUmbrellaId(dependent);
  const dependencyUmbrella = taskUmbrellaId(dependency);
  if (!dependentUmbrella || !dependencyUmbrella || dependentUmbrella === dependencyUmbrella) return false;
  const left = factsByUmbrella.get(dependentUmbrella);
  const right = factsByUmbrella.get(dependencyUmbrella);
  if (left && right) return left.hasSeparateBranch && right.hasSeparateBranch;
  // Without run facts, differing parents is enough to warn (BIT-301 / BIT-312 case).
  return true;
}

/** True when the blocker umbrella is on base and the dependent umbrella has synced since then. */
function isCrossUmbrellaCodeAvailable(
  dependentUmbrellaId: string,
  dependencyUmbrellaId: string,
  factsByUmbrella: ReadonlyMap<string, UmbrellaSyncFact>,
  dependencyUmbrellaFinishedAt?: string,
): boolean {
  const dependencyFact = factsByUmbrella.get(dependencyUmbrellaId);
  const dependentFact = factsByUmbrella.get(dependentUmbrellaId);
  const onBaseAt = dependencyFact?.mergedToBaseAt ?? dependencyUmbrellaFinishedAt;
  const syncedAt = dependentFact?.syncedFromBaseAt;
  if (!onBaseAt || !syncedAt) return false;
  return syncedAt >= onBaseAt;
}

/**
 * Unfinished deps plus finished cross-umbrella deps whose code is not yet in the dependent
 * umbrella's branch, in `dependsOn` order.
 */
export function blockingTasksWithSync<T extends Pick<Task, "id" | "status" | "parentId">>(
  task: Pick<Task, "dependsOn" | "parentId">,
  tasksById: ReadonlyMap<string, T>,
  factsByUmbrella: ReadonlyMap<string, UmbrellaSyncFact>,
  finishedAtByUmbrella: ReadonlyMap<string, string> = new Map(),
): DependencyBlockerInfo<T>[] {
  const blockers: DependencyBlockerInfo<T>[] = [];
  for (const id of task.dependsOn ?? []) {
    const dependency = tasksById.get(id);
    if (dependency === undefined) continue;
    if (!isTaskFinished(dependency)) {
      blockers.push({ task: dependency, reason: "unfinished" });
      continue;
    }
    if (!isCrossUmbrellaBranchDependency(task, dependency, factsByUmbrella)) continue;
    const dependentUmbrella = taskUmbrellaId(task);
    const dependencyUmbrella = taskUmbrellaId(dependency);
    if (!dependentUmbrella || !dependencyUmbrella) continue;
    const available = isCrossUmbrellaCodeAvailable(
      dependentUmbrella,
      dependencyUmbrella,
      factsByUmbrella,
      finishedAtByUmbrella.get(dependencyUmbrella),
    );
    if (!available) blockers.push({ task: dependency, reason: "done_not_in_branch" });
  }
  return blockers;
}

/** Label for `blockedBy` arrays: bare code, or `CODE (done, not in this branch)`. */
export function dependencyBlockerLabel(codeOrId: string, reason: DependencyBlockReason): string {
  return reason === "done_not_in_branch" ? `${codeOrId} (done, not in this branch)` : codeOrId;
}

/** Warning text when a cross-umbrella `dependsOn` link is created (#BIT-335). */
export function crossUmbrellaDependsWarning(input: {
  readonly dependencyCode: string;
  readonly dependencyUmbrellaCode: string;
  readonly dependentUmbrellaCode: string;
}): string {
  return (
    `Cross-umbrella dependency on ${input.dependencyCode} (under ${input.dependencyUmbrellaCode}): ` +
    `its code will not reach this umbrella's worktree until ${input.dependencyUmbrellaCode} is merged ` +
    `to the base branch and this umbrella (${input.dependentUmbrellaCode}) is synced via sync_umbrella_from_base.`
  );
}
