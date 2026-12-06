import { type T3RemoteProject, T3RemoteProjectSchema } from "@bitig/core";
import type { T3CallTool } from "./session";
import { T3McpError } from "./errors";
import { firstTextField, isRecord, omitUndefined, parseItems, positionOrUndefined } from "../records";

/** Bounds a single T3 host project operation (connect + one tool call). */
export const T3_PROJECT_OPERATION_TIMEOUT_MS = 20_000;
/** `t3_project_list` page size; T3 caps `limit` at 100. */
export const T3_PROJECT_LIST_PAGE_LIMIT = 100;
/** Stops paging after this many pages, so a misbehaving host cannot keep the Worker busy. */
export const T3_PROJECT_LIST_MAX_PAGES = 50;

function parseRemoteProject(item: unknown): T3RemoteProject | undefined {
  if (!isRecord(item)) return undefined;
  const id = firstTextField(item, "id");
  if (!id) return undefined;
  return T3RemoteProjectSchema.safeParse({
    id,
    title: firstTextField(item, "title", "displayName") ?? id,
    ...omitUndefined({
      workspaceRoot: firstTextField(item, "workspaceRoot"),
      displayName: firstTextField(item, "displayName"),
    }),
  }).data;
}

export async function listProjects(callTool: T3CallTool): Promise<T3RemoteProject[]> {
  const payload = await callTool("t3_project_list", {});
  return parseItems(payload.projects, parseRemoteProject);
}

export async function listAllProjects(callTool: T3CallTool): Promise<T3RemoteProject[]> {
  const byId = new Map<string, T3RemoteProject>();
  let cursor: number | undefined;
  for (let page = 0; page < T3_PROJECT_LIST_MAX_PAGES; page += 1) {
    const payload = await callTool("t3_project_list", {
      limit: T3_PROJECT_LIST_PAGE_LIMIT,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    for (const project of parseItems(payload.projects, parseRemoteProject)) {
      if (!byId.has(project.id)) byId.set(project.id, project);
    }
    const next = positionOrUndefined(payload.nextCursor);
    if (next === undefined || next === cursor) {
      return [...byId.values()];
    }
    cursor = next;
  }
  throw new T3McpError(
    "too_many_projects",
    `T3 returned more than ${String(T3_PROJECT_LIST_MAX_PAGES * T3_PROJECT_LIST_PAGE_LIMIT)} projects; cannot check folder registration`,
  );
}

export async function registerProject(
  callTool: T3CallTool,
  { title, workspaceRoot }: { readonly title: string; readonly workspaceRoot: string },
): Promise<T3RemoteProject> {
  const payload = await callTool("t3_project_create", { title, workspaceRoot });
  const project = parseRemoteProject(isRecord(payload.project) ? payload.project : payload);
  if (!project) {
    throw new T3McpError("invalid_response", "T3 registered the folder but did not return the project ID");
  }
  return project;
}
