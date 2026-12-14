import type { AgentRun } from "../t3";

/** What an umbrella run has not reported of the clean Git state its children branch from (#BIT-455). */
export function missingCleanGitFields(run: AgentRun): string[] {
  const missing: string[] = (["branch", "headSha", "worktreePath"] as const).filter((field) => !run[field]?.trim());
  if (run.dirty !== false || run.uncommittedChanges === true) missing.push("dirty: false");
  return missing;
}
