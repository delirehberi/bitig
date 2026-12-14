import type { AgentRun } from "../t3";
import type { Task } from "../types";

/** Prefix written by `flagUmbrellaMissingGit` (#BIT-455) when an umbrella ends without clean Git metadata. */
export const UMBRELLA_MISSING_GIT_NEEDS_HUMAN_PREFIX =
  "Umbrella run finished with waiting children but without clean git metadata";

/** What an umbrella run has not reported of the clean Git state its children branch from (#BIT-455). */
export function missingCleanGitFields(run: AgentRun): string[] {
  const missing: string[] = (["branch", "headSha", "worktreePath"] as const).filter((field) => !run[field]?.trim());
  if (run.dirty !== false || run.uncommittedChanges === true) missing.push("dirty: false");
  return missing;
}

export function isUmbrellaMissingGitNeedsHuman(needsHuman: string | undefined): boolean {
  return Boolean(needsHuman?.startsWith(UMBRELLA_MISSING_GIT_NEEDS_HUMAN_PREFIX));
}

/** Whether `task.needsHuman` is only Bitig's own missing-git notice on a still-finished umbrella (#BIT-458). */
export function isAutoFlaggedMissingGitUmbrella(task: Pick<Task, "needsHuman">, run: AgentRun | undefined): boolean {
  return (
    isUmbrellaMissingGitNeedsHuman(task.needsHuman) &&
    run?.state === "finished" &&
    missingCleanGitFields(run).length > 0
  );
}
