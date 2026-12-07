import { matchesProjectMemoryPath, type ProjectMemoryEntry } from "@bitig/core";
import type { D1ProjectMemoryStore } from "@bitig/storage-d1";
import { upsertProjectMemoryVector, type ProjectMemoryVectorBindings } from "./vector-index";

export interface ChangedPathsFlagDeps {
  readonly store: Pick<D1ProjectMemoryStore, "list" | "update">;
  readonly vectors?: ProjectMemoryVectorBindings | undefined;
}

/**
 * Marks live entries anchored to a changed file as `needs_verify` (#BIT-240). Active entries are
 * flagged in D1; every affected entry, including ones flagged by an earlier report, has its
 * Vectorize vector re-synced. That makes a retry after a failed sync repair the index, because the
 * D1 status change is not repeated.
 */
export async function flagProjectMemoryForChangedPaths(
  deps: ChangedPathsFlagDeps,
  projectId: string,
  changedPaths: readonly string[],
): Promise<ProjectMemoryEntry[]> {
  if (changedPaths.length === 0) return [];
  const entries = await deps.store.list(projectId);
  const affected = entries.filter(
    (entry) =>
      entry.status !== "superseded" &&
      entry.anchors.some((anchor) => changedPaths.some((path) => matchesProjectMemoryPath(anchor, path))),
  );

  const synced: ProjectMemoryEntry[] = [];
  for (const entry of affected) {
    const current =
      entry.status === "active" ? await deps.store.update(projectId, entry.id, { status: "needs_verify" }) : entry;
    if (deps.vectors) await upsertProjectMemoryVector(deps.vectors, current);
    synced.push(current);
  }
  return synced;
}
