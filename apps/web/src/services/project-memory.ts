import {
  ProjectMemoryEntrySchema,
  ProjectMemorySearchHitSchema,
  type CreateProjectMemoryInput,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
  type ProjectMemoryStatus,
  type ResolveProjectMemoryContradictionInput,
  type UpdateProjectMemoryInput,
} from "@bitig/core";
import { RunOrchestrationApiError, isRecord, request } from "./run-orchestration";

/**
 * REST client for project memory (#BIT-234): browse, search (using the hybrid memory search
 * endpoint once available, falling back to the list keyword query otherwise), create, edit,
 * delete, verify, and resolve flagged contradictions.
 */

export interface ProjectMemoryListParams {
  readonly kind?: ProjectMemoryKind | undefined;
  readonly status?: ProjectMemoryStatus | undefined;
  readonly tag?: string | undefined;
  readonly roleScope?: string | undefined;
  readonly hasContradiction?: boolean | undefined;
  readonly q?: string | undefined;
}

export interface ProjectMemoryListResponse {
  readonly entries: ProjectMemoryEntry[];
  readonly taskCodes: Record<string, string>;
}

export interface ProjectMemorySearchResponse extends ProjectMemoryListResponse {
  readonly usedSearchEndpoint: boolean;
}

interface ProjectMemoryEntryResponse {
  readonly entry: ProjectMemoryEntry;
}

export interface ProjectMemoryResolveResponse {
  readonly entry: ProjectMemoryEntry;
  readonly superseded: ProjectMemoryEntry | null;
}

function isStringMap(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) return false;
  return Object.values(value).every((item) => typeof item === "string");
}

function parseEntryArray(value: unknown): ProjectMemoryEntry[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: ProjectMemoryEntry[] = [];
  for (const item of value) {
    const result = ProjectMemoryEntrySchema.safeParse(item);
    if (!result.success) return null;
    parsed.push(result.data);
  }
  return parsed;
}

function isEntryResponse(body: unknown): body is ProjectMemoryEntryResponse {
  return isRecord(body) && ProjectMemoryEntrySchema.safeParse(body.entry).success;
}

function isResolveResponse(body: unknown): body is ProjectMemoryResolveResponse {
  if (!isRecord(body) || !ProjectMemoryEntrySchema.safeParse(body.entry).success) return false;
  if (body.superseded === null || body.superseded === undefined) return true;
  return ProjectMemoryEntrySchema.safeParse(body.superseded).success;
}

function isListResponse(body: unknown): body is { entries: ProjectMemoryEntry[]; taskCodes?: Record<string, string> } {
  if (!isRecord(body)) return false;
  if (parseEntryArray(body.entries) === null) return false;
  if (body.taskCodes !== undefined && !isStringMap(body.taskCodes)) return false;
  return true;
}

function parseSearchEntryArray(value: unknown): ProjectMemoryEntry[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: ProjectMemoryEntry[] = [];
  for (const item of value) {
    const plain = ProjectMemoryEntrySchema.safeParse(item);
    if (plain.success) {
      parsed.push(plain.data);
      continue;
    }
    const hit = ProjectMemorySearchHitSchema.safeParse(item);
    if (!hit.success) return null;
    const stripped = ProjectMemoryEntrySchema.safeParse(
      Object.fromEntries(Object.entries(hit.data).filter(([key]) => key !== "score" && key !== "matchedBy")),
    );
    if (!stripped.success) return null;
    parsed.push(stripped.data);
  }
  return parsed;
}

/**
 * Accepts `{ entries }`, `{ results }`, or a bare array (with either plain entries or
 * `ProjectMemorySearchHit` items containing `score` and `matchedBy` from #BIT-233).
 */
function parseSearchPayload(body: unknown): ProjectMemoryListResponse | null {
  if (Array.isArray(body)) {
    const entries = parseSearchEntryArray(body);
    return entries ? { entries, taskCodes: {} } : null;
  }
  if (!isRecord(body)) return null;
  const rawList = "entries" in body ? body.entries : "results" in body ? body.results : null;
  const entries = parseSearchEntryArray(rawList);
  if (!entries) return null;
  const taskCodes = isStringMap(body.taskCodes) ? body.taskCodes : {};
  return { entries, taskCodes };
}

function isSearchPayload(body: unknown): body is unknown {
  return parseSearchPayload(body) !== null;
}

function projectMemoryBasePath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/memory`;
}

function buildQueryString(params: ProjectMemoryListParams): string {
  const qs = new URLSearchParams();
  if (params.kind) qs.set("kind", params.kind);
  if (params.status) qs.set("status", params.status);
  if (params.tag) qs.set("tag", params.tag);
  if (params.roleScope) qs.set("roleScope", params.roleScope);
  if (params.hasContradiction !== undefined) {
    qs.set("hasContradiction", params.hasContradiction ? "true" : "false");
  }
  if (params.q && params.q.trim().length > 0) qs.set("q", params.q.trim());
  const encoded = qs.toString();
  return encoded.length > 0 ? `?${encoded}` : "";
}

export async function listProjectMemory(
  projectId: string,
  params: ProjectMemoryListParams = {},
  signal?: AbortSignal,
): Promise<ProjectMemoryListResponse> {
  const response = await request(
    `${projectMemoryBasePath(projectId)}${buildQueryString(params)}`,
    { signal, withActiveOrg: true, fallback: "Could not load project memory" },
    isListResponse,
  );
  return {
    entries: response.entries,
    taskCodes: response.taskCodes ?? {},
  };
}

/**
 * Queries the dedicated memory search endpoint (`GET /api/projects/:id/memory/search`) once
 * available, falling back cleanly to `GET /api/projects/:id/memory?q=...` when the endpoint
 * responds with 404 or 405.
 */
export async function searchProjectMemory(
  projectId: string,
  params: ProjectMemoryListParams & { readonly q: string },
  signal?: AbortSignal,
): Promise<ProjectMemorySearchResponse> {
  const query = params.q.trim();
  if (query.length === 0) {
    const listed = await listProjectMemory(projectId, params, signal);
    return { ...listed, usedSearchEndpoint: false };
  }
  try {
    const raw = await request(
      `${projectMemoryBasePath(projectId)}/search${buildQueryString({ ...params, q: query })}`,
      { signal, withActiveOrg: true, fallback: "Could not search project memory" },
      isSearchPayload,
    );
    const parsed = parseSearchPayload(raw);
    if (parsed) {
      return { ...parsed, usedSearchEndpoint: true };
    }
  } catch (err: unknown) {
    if (err instanceof RunOrchestrationApiError && (err.status === 404 || err.status === 405)) {
      const fallback = await listProjectMemory(projectId, { ...params, q: query }, signal);
      return { ...fallback, usedSearchEndpoint: false };
    }
    throw err;
  }
  const fallback = await listProjectMemory(projectId, { ...params, q: query }, signal);
  return { ...fallback, usedSearchEndpoint: false };
}

export async function createProjectMemory(
  projectId: string,
  input: CreateProjectMemoryInput,
  signal?: AbortSignal,
): Promise<ProjectMemoryEntry> {
  const response = await request(
    projectMemoryBasePath(projectId),
    { method: "POST", body: input, signal, withActiveOrg: true, fallback: "Could not create memory entry" },
    isEntryResponse,
  );
  return response.entry;
}

export async function updateProjectMemory(
  projectId: string,
  entryId: string,
  patch: UpdateProjectMemoryInput,
  signal?: AbortSignal,
): Promise<ProjectMemoryEntry> {
  const response = await request(
    `${projectMemoryBasePath(projectId)}/${encodeURIComponent(entryId)}`,
    { method: "PATCH", body: patch, signal, withActiveOrg: true, fallback: "Could not save memory entry" },
    isEntryResponse,
  );
  return response.entry;
}

export async function deleteProjectMemory(projectId: string, entryId: string, signal?: AbortSignal): Promise<void> {
  await request(
    `${projectMemoryBasePath(projectId)}/${encodeURIComponent(entryId)}`,
    { method: "DELETE", signal, withActiveOrg: true, fallback: "Could not delete memory entry" },
    (body): body is undefined => body === undefined,
  );
}

export async function verifyProjectMemory(
  projectId: string,
  entryId: string,
  signal?: AbortSignal,
): Promise<ProjectMemoryEntry> {
  const response = await request(
    `${projectMemoryBasePath(projectId)}/${encodeURIComponent(entryId)}/verify`,
    { method: "POST", signal, withActiveOrg: true, fallback: "Could not mark memory entry verified" },
    isEntryResponse,
  );
  return response.entry;
}

export async function resolveProjectMemoryContradiction(
  projectId: string,
  entryId: string,
  input: ResolveProjectMemoryContradictionInput,
  signal?: AbortSignal,
): Promise<ProjectMemoryResolveResponse> {
  const response = await request(
    `${projectMemoryBasePath(projectId)}/${encodeURIComponent(entryId)}/resolve-contradiction`,
    {
      method: "POST",
      body: input,
      signal,
      withActiveOrg: true,
      fallback: "Could not resolve contradiction",
    },
    isResolveResponse,
  );
  return {
    entry: response.entry,
    superseded: response.superseded ?? null,
  };
}

/** The project brief the role-bound run prompts start with (#BIT-239). `stale` is only ever true for an unpinned brief. */
export interface ProjectBrief {
  readonly body: string;
  readonly pinned: boolean;
  readonly generatedAt: string;
  readonly stale: boolean;
}

interface ProjectBriefResponse {
  readonly brief: ProjectBrief | null;
}

function isProjectBriefResponse(body: unknown): body is ProjectBriefResponse {
  if (!isRecord(body)) return false;
  if (body.brief === null) return true;
  return (
    isRecord(body.brief) &&
    typeof body.brief.body === "string" &&
    typeof body.brief.pinned === "boolean" &&
    typeof body.brief.generatedAt === "string" &&
    typeof body.brief.stale === "boolean"
  );
}

function projectBriefPath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/brief`;
}

/** Resolves to `null` when the project has no brief yet (it is generated on the next role-bound run). */
export async function getProjectBrief(projectId: string, signal?: AbortSignal): Promise<ProjectBrief | null> {
  const response = await request(
    projectBriefPath(projectId),
    { signal, withActiveOrg: true, fallback: "Could not load the project brief" },
    isProjectBriefResponse,
  );
  return response.brief;
}

/** Saves a human edit and pins it, so later runs use it instead of regenerating from memory. */
export async function saveProjectBrief(projectId: string, body: string, signal?: AbortSignal): Promise<void> {
  await request(
    projectBriefPath(projectId),
    { method: "PUT", body: { body }, signal, withActiveOrg: true, fallback: "Could not pin the project brief" },
    (value): value is unknown => isRecord(value) && isRecord(value.brief),
  );
}

/** Unpins the brief, so the next role-bound run regenerates it from active memory. */
export async function unpinProjectBrief(projectId: string, signal?: AbortSignal): Promise<void> {
  await request(
    projectBriefPath(projectId),
    { method: "DELETE", signal, withActiveOrg: true, fallback: "Could not unpin the project brief" },
    (body): body is undefined => body === undefined,
  );
}
