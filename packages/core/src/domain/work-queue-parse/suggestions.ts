import type { WorkQueueProjectRef } from "../work-queue-parse";

const SUGGESTION_LIMIT = 3;
const SUGGESTION_MAX_DISTANCE = 2;
const SUGGESTION_SCORE_NAME = 0;
const SUGGESTION_SCORE_KEY_PREFIX = 1;
const SUGGESTION_SCORE_NEAR_BASE = 2;

/**
 * Suggests known project keys for an unknown key. A match on the project name
 * (prefix or initials) ranks first, then a key prefix, then a small edit
 * distance. Suggestions are only hints; the caller decides what to do with them.
 */
export function suggestProjectKeys(key: string, projects: readonly WorkQueueProjectRef[]): string[] {
  const bestScore = new Map<string, number>();

  for (const project of projects) {
    const projectKey = project.key.toUpperCase();
    const score = scoreSuggestion(key, projectKey, project.name.trim().toUpperCase());
    if (score === undefined) continue;
    const current = bestScore.get(projectKey);
    if (current === undefined || score < current) {
      bestScore.set(projectKey, score);
    }
  }

  return [...bestScore.entries()]
    .sort(([keyA, scoreA], [keyB, scoreB]) => scoreA - scoreB || keyA.localeCompare(keyB))
    .slice(0, SUGGESTION_LIMIT)
    .map(([projectKey]) => projectKey);
}

function scoreSuggestion(key: string, projectKey: string, name: string): number | undefined {
  if (name.startsWith(key) || initialsOf(name) === key) return SUGGESTION_SCORE_NAME;
  if (projectKey.startsWith(key)) return SUGGESTION_SCORE_KEY_PREFIX;
  const distance = editDistance(key, projectKey);
  if (distance <= SUGGESTION_MAX_DISTANCE) return SUGGESTION_SCORE_NEAR_BASE + distance;
  return undefined;
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0))
    .join("");
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current: number[] = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
