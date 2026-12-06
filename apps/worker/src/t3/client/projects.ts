import { type T3RemoteProject, T3RemoteProjectSchema } from "@bitig/core";

/** Bounds a single T3 host project operation (connect + one tool call). */
export const T3_PROJECT_OPERATION_TIMEOUT_MS = 20_000;
/** `t3_project_list` page size; T3 caps `limit` at 100. */
export const T3_PROJECT_LIST_PAGE_LIMIT = 100;
/** Stops paging after this many pages, so a misbehaving host cannot keep the Worker busy. */
export const T3_PROJECT_LIST_MAX_PAGES = 50;

export function parseRemoteProject(item: unknown): T3RemoteProject | undefined {
  if (!item || typeof item !== "object") {
    return undefined;
  }
  const rec = item as Record<string, unknown>;
  const id = typeof rec.id === "string" ? rec.id.trim() : "";
  const title =
    typeof rec.title === "string" && rec.title.trim().length > 0
      ? rec.title.trim()
      : typeof rec.displayName === "string" && rec.displayName.trim().length > 0
        ? rec.displayName.trim()
        : id;
  if (!id || !title) {
    return undefined;
  }
  const parsed = T3RemoteProjectSchema.safeParse({
    id,
    title,
    ...(typeof rec.workspaceRoot === "string" && rec.workspaceRoot.trim().length > 0
      ? { workspaceRoot: rec.workspaceRoot.trim() }
      : {}),
    ...(typeof rec.displayName === "string" && rec.displayName.trim().length > 0
      ? { displayName: rec.displayName.trim() }
      : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

export function parseRemoteProjects(rawProjects: unknown): T3RemoteProject[] {
  if (!Array.isArray(rawProjects)) return [];
  const projects: T3RemoteProject[] = [];
  for (const item of rawProjects) {
    const project = parseRemoteProject(item);
    if (project) projects.push(project);
  }
  return projects;
}
