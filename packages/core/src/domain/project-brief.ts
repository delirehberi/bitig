/**
 * The short project brief every role-bound run prompt starts with (#BIT-239). Environment-neutral.
 */
import { z } from "zod";
import type { ProjectMemoryEntry, ProjectMemoryKind } from "./project-memory";

/** About 2k tokens at four characters per token. */
export const PROJECT_BRIEF_CHAR_MAX = 8000;
/** Total memory text sent to the model, so one regeneration stays cheap. */
export const PROJECT_BRIEF_SOURCE_CHAR_MAX = 24000;

/** A person's edit to the brief. It is pinned, so it must fit the same cap as a generated brief. */
export const ProjectBriefEditInputSchema = z.strictObject({
  body: z.string().trim().min(1).max(PROJECT_BRIEF_CHAR_MAX),
});

/** Brief material first: stack and structure, then the commands and gotchas a run needs most. */
const BRIEF_KIND_PRIORITY: Record<ProjectMemoryKind, number> = {
  architecture: 0,
  command: 1,
  gotcha: 2,
  convention: 3,
  file_map: 4,
  decision: 5,
  glossary: 6,
};

/**
 * Picks the active entries that feed a brief, most useful kinds first, and stops once the
 * character budget is spent. The entry that crosses the budget is cut short rather than dropped.
 */
export function selectBriefSourceEntries(
  entries: readonly ProjectMemoryEntry[],
  maxChars: number = PROJECT_BRIEF_SOURCE_CHAR_MAX,
): ProjectMemoryEntry[] {
  const ordered = entries
    .filter((entry) => entry.status === "active")
    .toSorted(
      (first, second) =>
        BRIEF_KIND_PRIORITY[first.kind] - BRIEF_KIND_PRIORITY[second.kind] || first.title.localeCompare(second.title),
    );
  const selected: ProjectMemoryEntry[] = [];
  let remaining = maxChars;
  for (const entry of ordered) {
    if (remaining <= 0) break;
    const body = entry.body.length <= remaining ? entry.body : entry.body.slice(0, remaining);
    selected.push({ ...entry, body });
    remaining -= body.length;
  }
  return selected;
}

/** Trims the brief to the size cap, ending on a clean ellipsis when it has to cut. */
export function clampProjectBrief(text: string, maxChars: number = PROJECT_BRIEF_CHAR_MAX): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * A brief is stale when memory changed after it was generated, or when no brief exists yet.
 * `dirtyAt` is the last memory change (from `project_brief_state`); `generatedAt` is the brief's
 * snapshot time. Equal times are not stale: the brief already reflects that change.
 */
export function isProjectBriefStale(dirtyAt: number | null, generatedAt: number | null): boolean {
  if (generatedAt === null) return true;
  return dirtyAt !== null && dirtyAt > generatedAt;
}
