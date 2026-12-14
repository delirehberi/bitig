/**
 * Rewrites raw queue `waitingReason` strings (including validation errors like
 * `"t3: parentTaskId: …"` and raw dependency UUIDs) into plain words for the UI (#BIT-457).
 */

export type TaskCodeLookup = ReadonlyMap<string, string>;

interface RewriteRule {
  readonly pattern: RegExp;
  readonly replace: (match: RegExpMatchArray, lookup?: TaskCodeLookup) => string;
}

const VALIDATION_PREFIX = /^(?:t3|validation):\s*(?:[a-z][a-z0-9_.-]*:\s*)?/i;
const LAUNCH_FAILED_PREFIX = /^Launch failed:\s*/i;
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

function resolveRef(raw: string, lookup?: TaskCodeLookup): string {
  const trimmed = raw.trim();
  return lookup?.get(trimmed) ?? trimmed;
}

function dependencyLabel(raw: string, lookup?: TaskCodeLookup): string {
  const trimmed = raw.trim();
  const resolved = lookup?.get(trimmed);
  if (resolved) return resolved;
  return IS_UUID.test(trimmed) ? "a dependency" : trimmed;
}

const REWRITE_RULES: readonly RewriteRule[] = [
  {
    pattern: /^Umbrella task (\S+) (?:must report|has not reported) its git metadata\b/i,
    replace: (match, lookup) => `Waiting for ${resolveRef(match[1] ?? "", lookup)} to report its git branch and commit`,
  },
  {
    pattern: /^Umbrella task (\S+) has uncommitted tracked changes\b/i,
    replace: (match, lookup) => `Waiting for ${resolveRef(match[1] ?? "", lookup)} to commit its changes first`,
  },
  {
    pattern: /^Umbrella task (\S+) has no T3 session\b/i,
    replace: (match, lookup) => `Waiting for ${resolveRef(match[1] ?? "", lookup)} to start a session first`,
  },
  {
    pattern: /^Umbrella task (\S+)'s (?:T3 )?session (?:is (\S+);|ended\b)/i,
    replace: (match, lookup) => `${resolveRef(match[1] ?? "", lookup)}'s session ended and needs to resume first`,
  },
  {
    pattern: /^Umbrella task (\S+) is already (\S+) and cannot launch child sessions/i,
    replace: (match, lookup) => `${resolveRef(match[1] ?? "", lookup)} is already ${match[2] ?? "finished"}`,
  },
  {
    pattern: /^Task \S+ must have parentId set to umbrella task (\S+)/i,
    replace: (match, lookup) => `Needs to be linked under ${resolveRef(match[1] ?? "", lookup)} before it can start`,
  },
  {
    pattern: /^This task already has an active T3 session \(([^)]+)\)/i,
    replace: (match) => `Already running (${match[1] ?? "active"})`,
  },
  {
    pattern: /^Waiting on dependency (\S+)$/i,
    replace: (match, lookup) => `Waiting on ${dependencyLabel(match[1] ?? "", lookup)}`,
  },
  {
    pattern: /^Dependency (\S+) failed$/i,
    replace: (match, lookup) => {
      const label = dependencyLabel(match[1] ?? "", lookup);
      return label === "a dependency" ? "A dependency failed" : `${label} failed`;
    },
  },
  {
    pattern: /^Waiting for dependency (\S+) to be merged$/i,
    replace: (match, lookup) => `Waiting for ${dependencyLabel(match[1] ?? "", lookup)} to be merged`,
  },
  {
    pattern: /^T3 host "[^"]+":\s*(.+)$/i,
    replace: (match) => (match[1] ?? "").trim(),
  },
];

function stripValidationPrefixes(text: string): string {
  let current = text;
  // Errors sometimes nest e.g. "t3: parentTaskId: ..." -> strip up to 3 prefixes safely.
  for (let i = 0; i < 3; i += 1) {
    const next = current.replace(VALIDATION_PREFIX, "").trim();
    if (next === current || next === "") break;
    current = next;
  }
  return current;
}

function replaceKnownTaskIds(text: string, lookup?: TaskCodeLookup): string {
  if (!lookup || lookup.size === 0) return text;
  return text.replace(UUID_PATTERN, (id) => lookup.get(id) ?? id);
}

function matchRewriteRule(text: string, lookup?: TaskCodeLookup): string | undefined {
  for (const rule of REWRITE_RULES) {
    const match = text.match(rule.pattern);
    if (match) return rule.replace(match, lookup);
  }
  return undefined;
}

function stripTechnicalJargon(text: string): string {
  return text
    .replace(/\s*via report_t3_git_metadata\b/gi, "")
    .replace(/\s*\(dirty:\s*false\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turns a queue entry's raw `waitingReason` into plain, readable text. Returns `null` when empty.
 */
export function formatWaitingReason(raw: string | null | undefined, taskCodeById?: TaskCodeLookup): string | null {
  const collapsed = raw?.replace(/\s+/g, " ").trim() ?? "";
  if (collapsed === "") return null;

  const hadLaunchPrefix = LAUNCH_FAILED_PREFIX.test(collapsed);
  const withoutLaunch = hadLaunchPrefix ? collapsed.replace(LAUNCH_FAILED_PREFIX, "").trim() : collapsed;
  const unwrapped = stripValidationPrefixes(withoutLaunch);
  const rewritten = matchRewriteRule(unwrapped, taskCodeById);
  if (rewritten) return rewritten;

  const cleaned = replaceKnownTaskIds(stripTechnicalJargon(unwrapped), taskCodeById);
  if (cleaned === "") return null;
  return hadLaunchPrefix ? `Could not start: ${cleaned}` : cleaned;
}
