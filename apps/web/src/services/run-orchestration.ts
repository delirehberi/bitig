import type {
  AiRouterApiStyle,
  ProjectRunSettings,
  ResolvedRunSelection,
  RunLevel,
  RunLevelModelBinding,
  T3ModelSelection,
  TaskRunProfile,
} from "@bitig/core";
import {
  RunOrchestrationApiError,
  isRecord,
  orgPath,
  request,
  type ApiIssue,
  type Guard,
  type RequestOptions,
} from "./run-orchestration/http";

export { RunOrchestrationApiError, isRecord, orgPath, request, type ApiIssue };

/**
 * REST client for run orchestration settings (#BIT-188): organisation run levels and their model map
 * (#BIT-186), the organisation AI router (#BIT-187), project run settings, and task run profiles.
 */

function callOrg<T>(
  orgIdOrSlug: string,
  suffix: string,
  options: Omit<RequestOptions, "withActiveOrg">,
  guard: Guard<T>,
): Promise<T> {
  return request(orgPath(orgIdOrSlug, suffix), { ...options, withActiveOrg: false }, guard);
}

function isRunLevelsResponse(body: unknown): body is RunLevelsResponse {
  return isRecord(body) && Array.isArray(body.levels) && Array.isArray(body.models);
}

function isAiRouterSettingsView(body: unknown): body is AiRouterSettingsView {
  return isRecord(body) && typeof body.baseUrl === "string" && typeof body.hasToken === "boolean";
}

function isAiRouterTestResult(body: unknown): body is AiRouterTestResult {
  return isRecord(body) && typeof body.ok === "boolean";
}

function isProjectRunSettings(body: unknown): body is ProjectRunSettings {
  return isRecord(body) && Array.isArray(body.serialPaths) && typeof body.maxParallelChildren === "number";
}

function isTaskRunProfileResponse(body: unknown): body is TaskRunProfileResponse {
  return (
    isRecord(body) &&
    (body.profile === null || isRecord(body.profile)) &&
    isRecord(body.resolved) &&
    typeof body.resolved.source === "string" &&
    typeof body.routerEnabled === "boolean"
  );
}

function isSuggestRunProfileResponse(body: unknown): body is SuggestRunProfileResponse {
  return isTaskRunProfileResponse(body) && typeof (body as unknown as Record<string, unknown>).stored === "boolean";
}

function isRunProfilesListResponse(body: unknown): body is RunProfilesListResponse {
  return isRecord(body) && Array.isArray(body.profiles) && Array.isArray(body.levels);
}

export interface RunLevelsResponse {
  readonly levels: RunLevel[];
  readonly models: RunLevelModelBinding[];
}

export interface SaveRunLevelsInput {
  readonly levels: readonly { key: string; label: string; description: string; order: number }[];
  /** Removed level key → the kept level that takes over its tasks and projects. */
  readonly replacementKeys?: Readonly<Record<string, string>> | undefined;
}

export function fetchRunLevels(orgIdOrSlug: string, signal?: AbortSignal): Promise<RunLevelsResponse> {
  return callOrg(orgIdOrSlug, "run-levels", { signal, fallback: "Could not load task levels" }, isRunLevelsResponse);
}

export function saveRunLevels(orgIdOrSlug: string, input: SaveRunLevelsInput): Promise<RunLevelsResponse> {
  return callOrg(
    orgIdOrSlug,
    "run-levels",
    { method: "PUT", body: input, fallback: "Could not save task levels" },
    isRunLevelsResponse,
  );
}

/** The router settings as the server shows them: the token is never returned, only whether it is set. */
export interface AiRouterSettingsView {
  readonly orgId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiStyle: AiRouterApiStyle;
  readonly hasToken: boolean;
  readonly tokenLast4?: string | undefined;
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly updatedAt?: string | undefined;
}

export interface SaveAiRouterInput {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiStyle: AiRouterApiStyle;
  readonly enabled: boolean;
  /** A new token replaces the stored one; omit to keep it. */
  readonly apiToken?: string | undefined;
  readonly clearToken?: boolean | undefined;
}

export interface AiRouterTestResult {
  readonly ok: boolean;
  readonly status?: number | undefined;
  readonly error?: string | undefined;
  readonly suggestion?: { readonly level: string; readonly reason: string; readonly confidence: number } | undefined;
}

export function fetchAiRouter(orgIdOrSlug: string, signal?: AbortSignal): Promise<AiRouterSettingsView> {
  return callOrg(
    orgIdOrSlug,
    "ai-router",
    { signal, fallback: "Could not load AI router settings" },
    isAiRouterSettingsView,
  );
}

export function saveAiRouter(orgIdOrSlug: string, input: SaveAiRouterInput): Promise<AiRouterSettingsView> {
  return callOrg(
    orgIdOrSlug,
    "ai-router",
    { method: "PUT", body: input, fallback: "Could not save AI router settings" },
    isAiRouterSettingsView,
  );
}

export function deleteAiRouter(orgIdOrSlug: string): Promise<AiRouterSettingsView> {
  return callOrg(
    orgIdOrSlug,
    "ai-router",
    { method: "DELETE", fallback: "Could not remove AI router settings" },
    isAiRouterSettingsView,
  );
}

/** Tests the endpoint with the unsaved form values; an omitted token falls back to the stored one. */
export function testAiRouter(
  orgIdOrSlug: string,
  input: { baseUrl: string; model: string; apiStyle: AiRouterApiStyle; apiToken?: string | undefined },
): Promise<AiRouterTestResult> {
  return callOrg(
    orgIdOrSlug,
    "ai-router/test",
    { method: "POST", body: input, fallback: "Could not test the AI router" },
    isAiRouterTestResult,
  );
}

export interface SaveProjectRunSettingsInput {
  readonly defaultRunLevel: string | null;
  readonly serialPaths: readonly string[];
  readonly maxParallelChildren: number;
}

export function fetchProjectRunSettings(projectId: string, signal?: AbortSignal): Promise<ProjectRunSettings> {
  return request(
    `/api/projects/${encodeURIComponent(projectId)}/run-settings`,
    { signal, withActiveOrg: true, fallback: "Could not load project run settings" },
    isProjectRunSettings,
  );
}

export function saveProjectRunSettings(
  projectId: string,
  input: SaveProjectRunSettingsInput,
): Promise<ProjectRunSettings> {
  return request(
    `/api/projects/${encodeURIComponent(projectId)}/run-settings`,
    { method: "PUT", body: input, withActiveOrg: true, fallback: "Could not save project run settings" },
    isProjectRunSettings,
  );
}

export interface StoredRunProfile extends TaskRunProfile {
  readonly taskId: string;
  readonly updatedBy?: string | undefined;
  readonly updatedAt?: string | undefined;
}

export interface TaskRunProfileResponse {
  readonly profile: StoredRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly nextLevelUp?: RunLevel | undefined;
  readonly routerEnabled: boolean;
}

/**
 * Why the AI router gave no suggestion (#BIT-208). `reason` is one of the server's classifications;
 * `status`, `field` and `confidence` are set only for the reasons that carry them.
 */
export interface RunProfileSuggestionFailure {
  readonly reason: string;
  readonly status?: number | undefined;
  readonly field?: string | undefined;
  readonly confidence?: number | undefined;
}

export interface SuggestRunProfileResponse extends TaskRunProfileResponse {
  /** False when the router answered nothing usable, or when a manual or agent profile is kept. */
  readonly stored: boolean;
  readonly suggestion: { readonly level: string; readonly reason: string } | null;
  /** Null or absent when a suggestion was produced or the router was not consulted. */
  readonly suggestionFailure?: RunProfileSuggestionFailure | null | undefined;
}

/** Fields a person sets on a task's run profile; `null` clears one. The server records `source: "manual"`. */
export interface SaveTaskRunProfileInput {
  readonly level: string | null;
  readonly selection: T3ModelSelection | null;
  readonly touches: readonly string[] | null;
  readonly parallelSafe: boolean | null;
  /** Cleared when a person changes the level, since the router's effort and reason belonged to the old one. */
  readonly effort?: null | undefined;
  readonly reason?: null | undefined;
  readonly confidence?: null | undefined;
}

export interface RunProfilesListResponse {
  readonly profiles: StoredRunProfile[];
  readonly levels: RunLevel[];
}

function taskPath(taskId: string, suffix: string): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/${suffix}`;
}

export function fetchTaskRunProfile(taskId: string, signal?: AbortSignal): Promise<TaskRunProfileResponse> {
  return request(
    taskPath(taskId, "run-profile"),
    { signal, withActiveOrg: true, fallback: "Could not load the run profile" },
    isTaskRunProfileResponse,
  );
}

export function saveTaskRunProfile(taskId: string, input: SaveTaskRunProfileInput): Promise<TaskRunProfileResponse> {
  return request(
    taskPath(taskId, "run-profile"),
    { method: "PUT", body: input, withActiveOrg: true, fallback: "Could not save the run profile" },
    isTaskRunProfileResponse,
  );
}

export function clearTaskRunProfile(taskId: string): Promise<TaskRunProfileResponse> {
  return request(
    taskPath(taskId, "run-profile"),
    { method: "DELETE", withActiveOrg: true, fallback: "Could not clear the run profile" },
    isTaskRunProfileResponse,
  );
}

export function suggestTaskRunProfile(taskId: string, signal?: AbortSignal): Promise<SuggestRunProfileResponse> {
  return request(
    taskPath(taskId, "run-profile/suggest"),
    { method: "POST", signal, withActiveOrg: true, fallback: "Could not get a suggestion from the AI router" },
    isSuggestRunProfileResponse,
  );
}

export function fetchRunProfiles(signal?: AbortSignal): Promise<RunProfilesListResponse> {
  return request(
    "/api/t3/run-profiles",
    { signal, withActiveOrg: true, fallback: "Could not load run profiles" },
    isRunProfilesListResponse,
  );
}
