import type { Project, ProjectResource, CreateProjectInput, UpdateProjectInput, Task } from "../types";
import type { RuntimeDeps } from "../../runtime/ids";
import { parseOrThrow } from "../errors";
import { CreateProjectInputSchema, ProjectSchema, UpdateProjectInputSchema } from "../schemas";
import { assertProjectKeyAvailable, deriveProjectKey } from "../ticket-codes";
import { toTimestamp } from "../../runtime/ids";
import { resolveClearable, nextUpdatedAt, resolveEnabledFlag } from "./common";

/** Adds resources only when there are some, as a copy; an empty list is the same as none. */
function withResources(
  project: Omit<Project, "resources">,
  resources: readonly ProjectResource[] | undefined,
): Project {
  const result: Project = { ...project };
  if (resources !== undefined && resources.length > 0) {
    result.resources = resources.map((resource) => ({ ...resource }));
  }
  return result;
}

/**
 * `takenKeys` are the keys of every existing project: a given key must not be among them, and a
 * derived one is made unique against them.
 */
export function buildProject(input: CreateProjectInput, deps: RuntimeDeps, takenKeys: Iterable<string>): Project {
  const parsed = parseOrThrow(CreateProjectInputSchema, input, "createProject");
  const taken = [...takenKeys];
  if (parsed.key !== undefined) assertProjectKeyAvailable(parsed.key, taken, "createProject");
  const now = toTimestamp(deps.clock());
  return parseOrThrow(
    ProjectSchema,
    withResources(
      {
        id: deps.generateId(),
        name: parsed.name,
        description: parsed.description,
        kind: parsed.kind,
        createdAt: now,
        updatedAt: now,
        key: parsed.key ?? deriveProjectKey(parsed.name, taken),
        ...(parsed.runNotificationLevel !== undefined
          ? { runNotificationLevel: parsed.runNotificationLevel }
          : {}),
      },
      parsed.resources,
    ),
    "createProject result",
  );
}

/** `otherKeys` are the keys of every other project; a new key must not be among them. */
export function applyProjectPatch(
  project: Project,
  patch: UpdateProjectInput,
  now: Date,
  otherKeys: Iterable<string>,
): Project {
  const parsed = parseOrThrow(UpdateProjectInputSchema, patch, "updateProject");
  if (parsed.key !== undefined && parsed.key !== project.key) {
    assertProjectKeyAvailable(parsed.key, otherKeys, "updateProject");
  }
  const { resources, archived, runNotificationLevel, ...rest } = project;
  const nextArchived = resolveEnabledFlag(archived, parsed.archived);
  const nextRunNotificationLevel = resolveClearable(runNotificationLevel, parsed.runNotificationLevel);
  return parseOrThrow(
    ProjectSchema,
    withResources(
      {
        ...rest,
        name: parsed.name ?? project.name,
        description: parsed.description ?? project.description,
        kind: parsed.kind ?? project.kind,
        updatedAt: nextUpdatedAt(project.updatedAt, now),
        ...(parsed.key !== undefined ? { key: parsed.key } : {}),
        ...(nextArchived !== undefined ? { archived: nextArchived } : {}),
        ...(nextRunNotificationLevel !== undefined
          ? { runNotificationLevel: nextRunNotificationLevel }
          : {}),
      },
      resolveClearable(resources, parsed.resources),
    ),
    "updateProject result",
  );
}

/** A deep copy: callers that mutate it never touch stored state. */
export function cloneProject(project: Project): Project {
  const copy = { ...project };
  if (project.resources !== undefined) {
    copy.resources = project.resources.map((resource) => ({ ...resource }));
  }
  return copy;
}

/** Projects are listed oldest first, with `id` as a stable tiebreaker. */
export function compareProjects(a: Project, b: Project): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Projects most recently worked on first. A project's activity is the newest
 * `updatedAt` among the project and its tasks, so editing any task moves its
 * project up. Ties fall back to `compareProjects`.
 */
export function sortProjectsByActivity(
  projects: readonly Project[],
  tasks: readonly Task[],
): Project[] {
  const activity = new Map<string, number>();
  for (const project of projects) activity.set(project.id, Date.parse(project.updatedAt));
  for (const task of tasks) {
    const current = activity.get(task.projectId);
    if (current === undefined) continue;
    const touched = Date.parse(task.updatedAt);
    if (touched > current) activity.set(task.projectId, touched);
  }
  return [...projects].sort(
    (a, b) =>
      (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0) || compareProjects(a, b),
  );
}
