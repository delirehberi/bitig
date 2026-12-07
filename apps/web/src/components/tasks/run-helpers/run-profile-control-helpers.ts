import type { RunLevel, T3ModelSelection } from "@bitig/core";
import type {
  RunProfileSuggestionFailure,
  StoredRunProfile,
  SuggestRunProfileResponse,
} from "../../../services/run-orchestration";
import { levelLabel } from "../run-profile-labels";

export const NO_LEVEL = "";

export interface RunProfileDraft {
  readonly level: string;
  readonly selection: T3ModelSelection | null;
  readonly touchesText: string;
  readonly parallelSafe: boolean;
}

export function draftFrom(profile: StoredRunProfile | null): RunProfileDraft {
  return {
    level: profile?.level ?? NO_LEVEL,
    selection: profile?.selection ?? null,
    touchesText: (profile?.touches ?? []).join("\n"),
    parallelSafe: profile?.parallelSafe ?? false,
  };
}

/** One path glob per line; blank lines are dropped and duplicates collapse on the server. */
export function parseTouches(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

const DEFAULT_LEVEL_NOTICE = "The router had no confident suggestion; the project default level applies.";

const STATIC_FAILURE_NOTICES: Partial<Record<RunProfileSuggestionFailure["reason"], string>> = {
  router_disabled: "The AI router is turned off for this organisation; the project default level applies.",
  not_configured: "The AI router is missing its base URL or model; the project default level applies.",
  no_token: "The AI router has no API token set; the project default level applies.",
  decrypt_failed: "The AI router's API token could not be read; save the token again in settings.",
  store_unavailable: "The AI router settings could not be loaded. Try again.",
  invalid_endpoint: "The AI router's base URL is not a valid endpoint; the project default level applies.",
  no_run_levels: "The organisation has no run levels to route to.",
  timeout: "The AI router did not answer in time; the project default level applies.",
  aborted: "The suggestion was cancelled; the project default level applies.",
  network_error: "The AI router could not be reached; the project default level applies.",
  bad_response_shape: "The AI router's reply was not in the expected format; the project default level applies.",
};

function dynamicFailureNotice(failure: RunProfileSuggestionFailure): string {
  if (failure.reason === "http_error") {
    return failure.status === undefined
      ? "The AI router returned an error; the project default level applies."
      : `The AI router returned HTTP ${String(failure.status)}; the project default level applies.`;
  }
  if (failure.reason === "validation_failed") {
    return failure.field === "unexpectedKey"
      ? "The AI router's suggestion had an unexpected field; the project default level applies."
      : `The AI router's suggestion had an invalid ${failure.field ?? "value"}; the project default level applies.`;
  }
  if (failure.reason === "low_confidence" && failure.confidence !== undefined) {
    return `The AI router was not confident enough (${failure.confidence.toFixed(2)}); the project default level applies.`;
  }
  return DEFAULT_LEVEL_NOTICE;
}

/** Cause-specific notice for a router run that produced no suggestion (#BIT-208). */
function suggestionFailureNotice(failure: RunProfileSuggestionFailure | null | undefined): string {
  if (!failure) return DEFAULT_LEVEL_NOTICE;
  return STATIC_FAILURE_NOTICES[failure.reason] ?? dynamicFailureNotice(failure);
}

export function formatSuggestNotice(
  response: SuggestRunProfileResponse,
  levels: readonly RunLevel[],
): string {
  if (response.stored && response.profile?.level) {
    return `Router suggested level ${levelLabel(levels, response.profile.level)}.`;
  }
  if (response.suggestion) {
    return `Router suggested level ${levelLabel(levels, response.suggestion.level)}, but the profile set by you or an agent is kept.`;
  }
  return suggestionFailureNotice(response.suggestionFailure);
}
