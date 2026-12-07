import type { AgentRunProviderVisit } from "@bitig/core";
import { TRANSIENT_RETRY_PROMPT } from "./constants";
import { label } from "./stop";

const GIT_STATUS_HINT = "Run `git status` first, because the last turn may have left uncommitted edits.";

function continuePrompt(stopMessage: string): string {
  return `Continue where you left off. The previous provider stopped (${stopMessage}). ${GIT_STATUS_HINT}`;
}

function resumePrompt(stopMessage: string): string {
  return (
    `Continue where you left off. Bitig paused this run because ${stopMessage}; the provider is available again. ` +
    GIT_STATUS_HINT
  );
}

/** What a continuation step sends to the run's last provider visit. */
export type ContinuationKind = "switch" | "retry" | "resume";

export function sendPrompt(kind: ContinuationKind, stopMessage: string): string {
  switch (kind) {
    case "switch":
      return continuePrompt(stopMessage);
    case "retry":
      return TRANSIENT_RETRY_PROMPT;
    case "resume":
      return resumePrompt(stopMessage);
  }
}

/** The comment recording a continuation that went through. */
export function continuedComment(
  target: AgentRunProviderVisit,
  { kind, stopMessage, manual }: { kind: ContinuationKind; stopMessage: string; manual: boolean },
): string {
  const onModel = `${label(target)}${target.levelKey ? ` at level ${target.levelKey}` : ""}`;
  if (manual) return `Continued on ${onModel}.`;
  switch (kind) {
    case "switch":
      return `${stopMessage}. Continued in place on ${onModel}.`;
    case "retry":
      return `${label(target)} stopped with a temporary provider error. Bitig retried it once on the same provider.`;
    case "resume":
      return `${label(target)} is available again. Bitig resumed the paused run on it.`;
  }
}
