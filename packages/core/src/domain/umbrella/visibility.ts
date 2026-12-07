import { DEFAULT_HIERARCHY_MODE } from "../constants";
import { isTaskFinished } from "../dependencies";
import type { HierarchyMode, Task } from "../types";

const EXPLICIT_UMBRELLA_TITLE_PATTERN = /(?:^umbrella(?:\s*[:\u2014-]|\s+)|\(umbrella\)|\bumbrella$)/i;

/**
 * Whether `task` carries an explicit umbrella marker (`#umbrella` label, `(umbrella)` in title, or
 * `Umbrella:` / `Umbrella ` title prefix). Does NOT match arbitrary uses of the word "umbrella" in
 * the middle of a leaf task's title (such as "umbrella children panel").
 */
export function hasExplicitUmbrellaMarker(
  task: Pick<Task, "title" | "labels">,
): boolean {
  if (task.labels?.some((label) => label.trim().toLowerCase() === "umbrella")) {
    return true;
  }
  return EXPLICIT_UMBRELLA_TITLE_PATTERN.test(task.title.trim());
}

/**
 * Whether `task` is hidden from the board and list under an open explicit umbrella parent
 * (#BIT-256).
 *
 * Returns `true` only when `mode === "explicit"`, `task.parentId` points to another task in
 * `byId` within the same project, and that parent is not finished (`done` or `archived`).
 * Nested umbrellas follow the same rule so only the top open ancestor shows; once a parent
 * finishes, its open children show again. Mentions, checklists, `dependsOn`, and legacy
 * hierarchy mode never hide anything.
 */
export function isHiddenUnderUmbrella(
  task: Pick<Task, "id" | "parentId" | "projectId">,
  byId: ReadonlyMap<string, Pick<Task, "id" | "parentId" | "projectId" | "status">>,
  mode: HierarchyMode = DEFAULT_HIERARCHY_MODE,
): boolean {
  if (mode !== "explicit") return false;
  if (!task.parentId || task.parentId === task.id) return false;
  const parent = byId.get(task.parentId);
  if (parent?.projectId !== task.projectId) return false;
  return !isTaskFinished(parent);
}
