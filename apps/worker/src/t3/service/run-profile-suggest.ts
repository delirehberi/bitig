import {
  canOverwriteRunProfile,
  NotFoundError,
  type ResolvedRunSelection,
  resolveTaskRef,
  type RunLevel,
  type TaskRunProfile,
} from "@bitig/core";
import {
  buildEffortValuesByLevel,
  type RunProfileSuggestion,
  type RunProfileSuggestionFailure,
} from "../router";
import { readCachedCapabilitiesForOrg } from "./capabilities";
import type { T3ServiceDeps } from "./deps";
import { resolveTaskRunProfileWithSelection } from "./run-profile";
import { createOrgRunProfileRouter } from "./run-profile-router";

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
function toClientSuggestionFailure(
  failure: RunProfileSuggestionFailure,
): RunProfileSuggestionFailure {
  if (failure.reason !== "http_error") {
    return failure;
  }
  return { reason: "http_error", status: failure.status };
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
  options?: SuggestTaskRunProfileOptions,
): Promise<SuggestTaskRunProfileResult> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) {
    throw new NotFoundError("task", taskId);
  }

  const existingProfile = await deps.store.getTaskRunProfile(task.id);
  if (
    (options?.onlyWhenUnprofiled && existingProfile !== undefined) ||
    (existingProfile !== undefined && !canOverwriteRunProfile(existingProfile, "router"))
  ) {
    const current = await resolveTaskRunProfileWithSelection(deps, task.id, {
      hostId: options?.hostId,
    });
    return {
      ...current,
      suggestion: null,
      suggestionFailure: null,
      stored: false,
      suggested: false,
    };
  }

  const creation = await createOrgRunProfileRouter(deps);
  if (!creation.ok) {
    logRunProfileSuggestionFailure(task.id, creation.failure);
    const current = await resolveTaskRunProfileWithSelection(deps, task.id, {
      hostId: options?.hostId,
    });
    return {
      ...current,
      suggestion: null,
      suggestionFailure: creation.failure,
      stored: false,
      suggested: false,
    };
  }

  const now = deps.now ? deps.now() : Date.now();
  const [projectSettings, mapping, cachedCaps] = await Promise.all([
    deps.store.getProjectRunSettings(task.projectId),
    deps.store.getProjectMapping(task.projectId),
    readCachedCapabilitiesForOrg(deps.store, options?.cache),
  ]);
  const targetHostId = options?.hostId ?? mapping?.hostId;
  const levels = await deps.store.listRunLevels({
    ...(targetHostId ? { hostId: targetHostId } : {}),
    now,
  });
  const effortValuesByLevel = buildEffortValuesByLevel(levels, cachedCaps);

  const outcome = await creation.router.suggest(
    {
      title: task.title,
      description: task.description,
      checklist: task.checklist,
      labels: task.labels,
    },
    {
      levels,
      effortValuesByLevel,
      serialPaths: projectSettings?.serialPaths ?? [],
      ...(options?.signal ? { signal: options.signal } : {}),
    },
  );

  if (!outcome.ok) {
    logRunProfileSuggestionFailure(task.id, outcome.failure);
    const current = await resolveTaskRunProfileWithSelection(deps, task.id, {
      hostId: targetHostId,
    });
    return {
      ...current,
      suggestion: null,
      suggestionFailure: toClientSuggestionFailure(outcome.failure),
      stored: false,
      suggested: false,
    };
  }
  const suggestion = outcome.suggestion;

  const saved = await deps.store.saveTaskRunProfile({
    taskId: task.id,
    level: suggestion.level,
    effort: suggestion.effort ?? null,
    touches: suggestion.touches,
    parallelSafe: suggestion.parallelSafe,
    source: "router",
    reason: suggestion.reason,
    confidence: suggestion.confidence,
    updatedBy: options?.actor ?? "router",
    now,
  });
  await deps.publishRealtime?.({ type: "task_run_profile.updated", taskId: task.id });

  const updated = await resolveTaskRunProfileWithSelection(deps, task.id, {
    hostId: targetHostId,
  });

  const wasStored = saved.source === "router";
  return {
    ...updated,
    profile: saved,
    suggestion,
    suggestionFailure: null,
    stored: wasStored,
    suggested: wasStored,
  };
}
