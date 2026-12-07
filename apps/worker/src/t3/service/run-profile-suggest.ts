import {
  canOverwriteRunProfile,
  NotFoundError,
  type ResolvedRunSelection,
  resolveTaskRef,
  type RunLevel,
  type Task,
  type TaskRunProfile,
} from "@bitig/core";
import { buildEffortValuesByLevel, type RunProfileSuggestion, type RunProfileSuggestionFailure } from "../router";
import { readCachedCapabilitiesForOrg } from "./capabilities";
import { currentTime, type T3ServiceDeps } from "./deps";
import { resolveTaskRunProfileWithSelection } from "./run-profile";
import { createOrgRunProfileRouter } from "./run-profile-router";
import { omitFalsy } from "../records";
import type { RunProfileRouter, RunProfileSuggestionOutcome } from "../router/types";

export interface SuggestTaskRunProfileOptions {
  readonly onlyWhenUnprofiled?: boolean | undefined;
  readonly actor?: string | undefined;
  readonly hostId?: string | undefined;
  readonly cache?: Cache | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface SuggestTaskRunProfileResult {
  readonly profile: TaskRunProfile | null;
  readonly resolved: ResolvedRunSelection;
  readonly suggestion: RunProfileSuggestion | null;
  /** Why no suggestion was produced; null when one was, or when the router was not consulted (#BIT-208). */
  readonly suggestionFailure: RunProfileSuggestionFailure | null;
  readonly stored: boolean;
  readonly suggested: boolean;
  readonly nextLevelUp?: RunLevel | undefined;
  readonly routerEnabled: boolean;
}

/**
 * Logs a router failure with its classification and, for HTTP errors, a truncated token-redacted
 * response body (#BIT-208, #BIT-210). The token is never logged.
 */
function logRunProfileSuggestionFailure(taskId: string, failure: RunProfileSuggestionFailure): void {
  console.warn("AI run-profile router returned no suggestion", { taskId, ...failure });
}

/** Drops the log-only `detail` so provider error bodies are not returned to API or MCP clients. */
function toClientSuggestionFailure(failure: RunProfileSuggestionFailure): RunProfileSuggestionFailure {
  if (failure.reason !== "http_error") {
    return failure;
  }
  return { reason: "http_error", status: failure.status };
}

/** The task's current profile, with why there is no suggestion; `null` when the router was not asked. */
async function withoutSuggestion(
  deps: T3ServiceDeps,
  taskId: string,
  hostId: string | undefined,
  suggestionFailure: RunProfileSuggestionFailure | null,
): Promise<SuggestTaskRunProfileResult> {
  return {
    ...(await resolveTaskRunProfileWithSelection(deps, taskId, { hostId })),
    suggestion: null,
    suggestionFailure,
    stored: false,
    suggested: false,
  };
}

async function askRouter(
  deps: T3ServiceDeps,
  router: RunProfileRouter,
  task: Task,
  options: SuggestTaskRunProfileOptions & { readonly now: number },
): Promise<{ readonly hostId: string | undefined; readonly outcome: RunProfileSuggestionOutcome }> {
  const [projectSettings, mapping, capabilities] = await Promise.all([
    deps.store.getProjectRunSettings(task.projectId),
    deps.store.getProjectMapping(task.projectId),
    readCachedCapabilitiesForOrg(deps.store, options.cache),
  ]);
  const hostId = options.hostId ?? mapping?.hostId;
  const levels = await deps.store.listRunLevels({ ...omitFalsy({ hostId }), now: options.now });
  const { title, description, checklist, labels } = task;
  const outcome = await router.suggest(
    { title, description, checklist, labels },
    {
      levels,
      effortValuesByLevel: buildEffortValuesByLevel(levels, capabilities),
      serialPaths: projectSettings?.serialPaths ?? [],
      signal: options.signal,
    },
  );
  return { hostId, outcome };
}

async function saveSuggestion(
  deps: T3ServiceDeps,
  taskId: string,
  suggestion: RunProfileSuggestion,
  saved: { readonly updatedBy: string; readonly now: number },
): Promise<TaskRunProfile> {
  const { level, effort = null, touches, parallelSafe, reason, confidence } = suggestion;
  const profile = await deps.store.saveTaskRunProfile({
    taskId,
    level,
    effort,
    touches,
    parallelSafe,
    source: "router",
    reason,
    confidence,
    ...saved,
  });
  await deps.publishRealtime?.({ type: "task_run_profile.updated", taskId });
  return profile;
}

/**
 * Runs the organisation's AI router for a task (on approval when unprofiled, or on demand via
 * `POST /api/tasks/:id/run-profile/suggest` and MCP `suggest_run_profile`, #BIT-187).
 *
 * - Stored with `source: "router"`; never overwrites a `manual` or `agent` profile.
 * - On failure, timeout, non-2xx, invalid JSON, or low confidence, no profile is stored so the
 *   project default level applies, and the reason is returned as `suggestionFailure` and logged.
 */
export async function suggestTaskRunProfile(
  deps: T3ServiceDeps,
  taskRef: string,
  options: SuggestTaskRunProfileOptions = {},
): Promise<SuggestTaskRunProfileResult> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    throw new NotFoundError("task", taskId);
  }

  const existingProfile = await deps.store.getTaskRunProfile(task.id);
  if (existingProfile && (options.onlyWhenUnprofiled || !canOverwriteRunProfile(existingProfile, "router"))) {
    return withoutSuggestion(deps, task.id, options.hostId, null);
  }

  const creation = await createOrgRunProfileRouter(deps);
  if (!creation.ok) {
    logRunProfileSuggestionFailure(task.id, creation.failure);
    return withoutSuggestion(deps, task.id, options.hostId, creation.failure);
  }

  const now = currentTime(deps);
  const { hostId, outcome } = await askRouter(deps, creation.router, task, { ...options, now });
  if (!outcome.ok) {
    logRunProfileSuggestionFailure(task.id, outcome.failure);
    return withoutSuggestion(deps, task.id, hostId, toClientSuggestionFailure(outcome.failure));
  }

  const { suggestion } = outcome;
  const profile = await saveSuggestion(deps, task.id, suggestion, { updatedBy: options.actor ?? "router", now });
  const stored = profile.source === "router";
  return {
    ...(await resolveTaskRunProfileWithSelection(deps, task.id, { hostId })),
    profile,
    suggestion,
    suggestionFailure: null,
    stored,
    suggested: stored,
  };
}
