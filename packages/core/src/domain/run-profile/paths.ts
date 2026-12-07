import { normalizePathGlob } from "./normalize";

/**
 * Checks whether two single path segments (no `/`) can match a common segment name.
 * Supports `*` (any characters within the segment) and `?` (any single character).
 * Uses exact product-automaton DP over the two segment patterns.
 */
function matchSegmentCharacters(left: string, right: string, neighbors: readonly [boolean, boolean, boolean]): boolean {
  if (left === "*" || right === "*") return neighbors[0] || neighbors[1];
  return (left === "?" || right === "?" || left === right) && neighbors[2];
}

function segmentPatternsOverlap(a: string, b: string): boolean {
  if (a === "*" || b === "*" || a === b) return true;

  const m = a.length;
  const n = b.length;
  const stride = n + 1;
  // dp[i * stride + j] = whether a[0..i-1] and b[0..j-1] can match the same string
  const dp = new Array<boolean>((m + 1) * stride).fill(false);
  dp[0] = true;

  for (let i = 1; i <= m; i++) {
    if (a.charAt(i - 1) === "*") dp[i * stride] = Boolean(dp[(i - 1) * stride]);
  }
  for (let j = 1; j <= n; j++) {
    if (b.charAt(j - 1) === "*") dp[j] = Boolean(dp[j - 1]);
  }

  for (let i = 1; i <= m; i++) {
    const ca = a.charAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cb = b.charAt(j - 1);
      dp[i * stride + j] = matchSegmentCharacters(ca, cb, [
        Boolean(dp[(i - 1) * stride + j]),
        Boolean(dp[i * stride + (j - 1)]),
        Boolean(dp[(i - 1) * stride + (j - 1)]),
      ]);
    }
  }

  return Boolean(dp[m * stride + n]);
}

/**
 * Expand simple brace expressions `{a,b}` in a glob pattern (bounded to prevent combinatorial blow-up).
 */
function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{");
  if (open < 0) return [pattern];
  const close = pattern.indexOf("}", open + 1);
  if (close < 0) return [pattern];
  const prefix = pattern.slice(0, open);
  const suffix = pattern.slice(close + 1);
  const body = pattern.slice(open + 1, close);
  const alternatives = body
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (alternatives.length === 0 || alternatives.length > 16) return [pattern];
  const results: string[] = [];
  for (const alt of alternatives) {
    for (const expanded of expandBraces(`${prefix}${alt}${suffix}`)) {
      results.push(expanded);
      if (results.length >= 64) return results;
    }
  }
  return results;
}

function splitGlobSegments(raw: string): string[] {
  const normalized = normalizePathGlob(raw);
  if (!normalized) return [];
  const rawSegments = normalized.split("/").filter(Boolean);
  // Collapse consecutive `**` segments
  const segments: string[] = [];
  for (const seg of rawSegments) {
    const normalizedSeg = seg.includes("**") ? "**" : seg;
    if (normalizedSeg === "**" && segments[segments.length - 1] === "**") continue;
    segments.push(normalizedSeg);
  }
  return segments;
}

/**
 * Whether two normalized segment lists can match the same file path, or where one matches a
 * directory prefix of the other (since touching a directory `packages/core` overlaps any file
 * inside `packages/core/**`).
 */
function globSegmentsOverlap(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;

  const m = a.length;
  const n = b.length;
  const memo = new Map<number, boolean>();

  const check = (i: number, j: number): boolean => {
    // If both patterns are exhausted, they matched the exact same path.
    if (i === m && j === n) return true;

    // If one pattern is exhausted and did not end with a wildcard-only match, check whether
    // the exhausted pattern represents a directory prefix of the other pattern (e.g.
    // `packages/core` vs `packages/core/src/index.ts`), or whether the remaining segments of
    // the other pattern are all `**` (which can match zero segments).
    if (i === m) {
      return exhaustedPrefixOverlaps(a, b, j);
    }
    if (j === n) {
      return exhaustedPrefixOverlaps(b, a, i);
    }

    const key = i * (n + 1) + j;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const segA = a[i] ?? "";
    const segB = b[j] ?? "";
    const result = matchGlobSegments([segA, segB], [i, j], check);

    memo.set(key, result);
    return result;
  };

  return check(0, 0);
}

function exhaustedPrefixOverlaps(prefix: readonly string[], remaining: readonly string[], index: number): boolean {
  if (index === remaining.length) return true;
  if (remaining[index] === "**" && exhaustedPrefixOverlaps(prefix, remaining, index + 1)) return true;
  const last = prefix[prefix.length - 1] ?? "";
  return last === "**" || !last.includes(".");
}

function matchGlobSegments(
  segments: readonly [string, string],
  position: readonly [number, number],
  check: (left: number, right: number) => boolean,
): boolean {
  const [left, right] = segments;
  const [leftIndex, rightIndex] = position;
  if (left === "**" && right === "**") {
    return check(leftIndex + 1, rightIndex) || check(leftIndex, rightIndex + 1) || check(leftIndex + 1, rightIndex + 1);
  }
  if (left === "**") return check(leftIndex + 1, rightIndex) || check(leftIndex, rightIndex + 1);
  if (right === "**") return check(leftIndex, rightIndex + 1) || check(leftIndex + 1, rightIndex);
  return segmentPatternsOverlap(left, right) && check(leftIndex + 1, rightIndex + 1);
}

/** Whether two individual path globs can match a common file path. */
export function globPairOverlaps(patternA: string, patternB: string): boolean {
  const expandedA = expandBraces(patternA);
  const expandedB = expandBraces(patternB);
  for (const a of expandedA) {
    const segsA = splitGlobSegments(a);
    if (segsA.length === 0) continue;
    for (const b of expandedB) {
      const segsB = splitGlobSegments(b);
      if (segsB.length === 0) continue;
      if (globSegmentsOverlap(segsA, segsB)) return true;
    }
  }
  return false;
}

/**
 * Returns the first pair of overlapping globs `[globA, globB]` between `a` and `b`,
 * or `undefined` when the two glob lists are disjoint.
 */
export function findOverlappingPaths(
  a: Iterable<string> | null | undefined,
  b: Iterable<string> | null | undefined,
): readonly [string, string] | undefined {
  if (!a || !b) return undefined;
  const listA = [...a].map(normalizePathGlob).filter(Boolean);
  const listB = [...b].map(normalizePathGlob).filter(Boolean);
  if (listA.length === 0 || listB.length === 0) return undefined;

  for (const patA of listA) {
    for (const patB of listB) {
      if (globPairOverlaps(patA, patB)) {
        return [patA, patB];
      }
    }
  }
  return undefined;
}

/**
 * Whether two path glob lists `a` and `b` can match any common file (#BIT-184).
 * Empty or missing glob lists do not overlap via `pathsOverlap` (note that `pickParallelBatch`
 * separately treats a task with no `touches` as non-parallelizable alongside others).
 */
export function pathsOverlap(a: Iterable<string> | null | undefined, b: Iterable<string> | null | undefined): boolean {
  return findOverlappingPaths(a, b) !== undefined;
}

/**
 * Returns the unique normalized file paths from `actualPaths` that do not match any glob in
 * `declaredTouches` (#BIT-190). When `declaredTouches` is empty or missing, returns `[]`.
 */
export function findOutOfBoundsPaths(
  declaredTouches: Iterable<string> | null | undefined,
  actualPaths: Iterable<string> | null | undefined,
): string[] {
  if (!declaredTouches || !actualPaths) return [];
  const globs = [...declaredTouches].map(normalizePathGlob).filter(Boolean);
  if (globs.length === 0) return [];
  const outOfBounds: string[] = [];
  const seen = new Set<string>();
  for (const rawPath of actualPaths) {
    const filePath = normalizePathGlob(rawPath);
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    const covered = globs.some((glob) => globPairOverlaps(glob, filePath));
    if (!covered) {
      outOfBounds.push(filePath);
    }
  }
  return outOfBounds;
}
