import { suggestProjectKeys } from "./work-queue-parse/suggestions";

/**
 * Free-text parser for the work queue prompt.
 *
 * Pure and environment-neutral: no model call and no I/O. It reads Bitig ticket
 * codes (`BIT-92`, `bit 92`, `#BIT-92`), ranges (`BIT-92 to 102`, `BIT-92..102`,
 * `BIT-92-102`, `BIT-92 through 102`) and exclusions (`except BIT-95`,
 * `but not BIT-95`) from a prompt.
 *
 * Codes are only ever emitted for project keys the caller knows. Unknown keys
 * are reported with suggestions and never substituted. Meaningful words that
 * were not understood are returned in `unparsed`, so the caller can decide
 * whether the model fallback is needed.
 */

export const MAX_WORK_QUEUE_ITEMS = 50;

const MIN_ITEM_NUMBER = 1;
const MAX_REFERENCE_DIGITS = 9;

/** Mirrors PROJECT_KEY_PATTERN: 2-10 characters, starting with a letter. */
const KEY_SOURCE = String.raw`[A-Za-z][A-Za-z0-9]{1,9}`;
/** Hyphen or whitespace between a key and its number. A hyphen marks a strict code. */
const SEPARATOR_SOURCE = String.raw`(?:\s*-\s*|\s+)`;
const NUMBER_SOURCE = String.raw`\d{1,${MAX_REFERENCE_DIGITS}}\b`;
const RANGE_SEPARATOR_SOURCE = String.raw`(?:\s*(?:\.\.|-)\s*|\s+(?:to|through|thru|till|until)\s+)`;

const RANGE_SOURCE = String.raw`#?(?<aKey>${KEY_SOURCE})(?<aSep>${SEPARATOR_SOURCE})(?<aNum>${NUMBER_SOURCE})${RANGE_SEPARATOR_SOURCE}(?:#?(?<bKey>${KEY_SOURCE})(?<bSep>${SEPARATOR_SOURCE}))?(?<bNum>${NUMBER_SOURCE})`;
const REF_SOURCE = String.raw`#?(?<rKey>${KEY_SOURCE})(?<rSep>${SEPARATOR_SOURCE})(?<rNum>${NUMBER_SOURCE})`;
const EXCLUDE_SOURCE = String.raw`(?<exclude>\bbut\s+not\b|\bother\s+than\b|\bexcept\b|\bexcluding\b|\bwithout\b|\bminus\b)`;
const RESET_SOURCE = String.raw`(?<reset>[\n;]|\.(?!\.))`;
const WORD_SOURCE = String.raw`(?<word>[A-Za-z]+)`;

const TOKEN_PATTERN = new RegExp([RANGE_SOURCE, REF_SOURCE, EXCLUDE_SOURCE, RESET_SOURCE, WORD_SOURCE].join("|"), "gi");

/**
 * Words that carry no meaning for the queue. Anything else left over ends up in
 * `unparsed`. Connectors such as `and` and `&` are neutral and do not end an
 * exclusion list.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  "a",
  "add",
  "all",
  "also",
  "an",
  "and",
  "both",
  "but",
  "do",
  "for",
  "from",
  "go",
  "in",
  "into",
  "it",
  "item",
  "items",
  "its",
  "next",
  "not",
  "of",
  "on",
  "or",
  "please",
  "plus",
  "queue",
  "run",
  "start",
  "task",
  "tasks",
  "the",
  "then",
  "them",
  "these",
  "those",
  "ticket",
  "tickets",
  "to",
  "with",
  "work",
]);

export interface WorkQueueProjectRef {
  readonly key: string;
  readonly name: string;
}

export interface WorkQueueItem {
  /** Uppercase project key, as registered on the project. */
  readonly key: string;
  readonly number: number;
  /** Text that produced the item. For range members this is the whole range text. */
  readonly raw: string;
}

export interface WorkQueueUnknownKey {
  /** Uppercase key that matched no known project. */
  readonly key: string;
  /** Project keys that look like a near match, best first. Never applied automatically. */
  readonly suggestions: readonly string[];
}

export interface WorkQueueParseResult {
  readonly items: WorkQueueItem[];
  readonly unknownKeys: WorkQueueUnknownKey[];
  /** Leftover meaningful words, in source order, de-duplicated case-insensitively. */
  readonly unparsed: string[];
  readonly warnings: string[];
}

type Token =
  | {
      readonly kind: "range";
      readonly raw: string;
      readonly aKey: string;
      readonly aNum: number;
      readonly aSpaced: boolean;
      readonly bKey: string;
      readonly bNum: number;
      readonly bSpaced: boolean;
    }
  | { readonly kind: "ref"; readonly raw: string; readonly key: string; readonly num: number; readonly spaced: boolean }
  | { readonly kind: "exclude" }
  | { readonly kind: "reset" }
  | { readonly kind: "word"; readonly word: string };

interface ParseContext {
  readonly knownProjects: readonly WorkQueueProjectRef[];
  readonly knownKeys: ReadonlySet<string>;
  readonly selected: WorkQueueItem[];
  readonly excluded: WorkQueueItem[];
  readonly unknown: Map<string, WorkQueueUnknownKey>;
  readonly unparsed: Map<string, string>;
  readonly warnings: string[];
  excluding: boolean;
}

/**
 * Extracts work queue items from free text.
 *
 * Rules:
 * - Items are emitted only for keys in `knownProjects` (case-insensitive).
 * - Space-separated references (`Bit 92`) count only when the key is known;
 *   otherwise the word is treated as ordinary text.
 * - A range never crosses projects, and it expands to at most MAX_WORK_QUEUE_ITEMS.
 * - Exclusions remove codes from the result. They carry across list connectors
 *   until a newline, `;`, sentence end, or a meaningful word.
 * - The total is capped at MAX_WORK_QUEUE_ITEMS after de-duplication and exclusion.
 */
export function parseWorkQueuePrompt(
  text: string,
  knownProjects: readonly WorkQueueProjectRef[],
): WorkQueueParseResult {
  const ctx: ParseContext = {
    knownProjects,
    knownKeys: new Set(knownProjects.map((project) => project.key.toUpperCase())),
    selected: [],
    excluded: [],
    unknown: new Map(),
    unparsed: new Map(),
    warnings: [],
    excluding: false,
  };

  for (const token of tokenize(text)) {
    applyToken(ctx, token);
  }

  return finalize(ctx);
}

type TokenGroups = Record<string, string | undefined>;

function rangeToken(raw: string, { aKey, aSep, aNum, bKey, bSep, bNum }: TokenGroups): Token | undefined {
  if (aKey === undefined || aSep === undefined || aNum === undefined || bNum === undefined) {
    return undefined;
  }
  const aSpaced = !aSep.includes("-");
  return {
    kind: "range",
    raw,
    aKey: aKey.toUpperCase(),
    aNum: Number(aNum),
    aSpaced,
    bKey: (bKey ?? aKey).toUpperCase(),
    bNum: Number(bNum),
    bSpaced: bSep === undefined ? aSpaced : !bSep.includes("-"),
  };
}

function refToken(raw: string, { rKey, rSep, rNum }: TokenGroups): Token | undefined {
  if (rKey === undefined || rSep === undefined || rNum === undefined) return undefined;
  return { kind: "ref", raw, key: rKey, num: Number(rNum), spaced: !rSep.includes("-") };
}

function keywordToken({ exclude, reset, word }: TokenGroups): Token | undefined {
  if (exclude !== undefined) return { kind: "exclude" };
  if (reset !== undefined) return { kind: "reset" };
  return word === undefined ? undefined : { kind: "word", word };
}

function* tokenize(text: string): Generator<Token> {
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const groups: TokenGroups = match.groups ?? {};
    const token = rangeToken(match[0], groups) ?? refToken(match[0], groups) ?? keywordToken(groups);
    if (token) yield token;
  }
}

function applyToken(ctx: ParseContext, token: Token): void {
  switch (token.kind) {
    case "range":
      applyRange(ctx, token);
      return;
    case "ref":
      applyRef(ctx, { key: token.key, number: token.num, raw: token.raw, spaced: token.spaced });
      return;
    case "exclude":
      ctx.excluding = true;
      return;
    case "reset":
      ctx.excluding = false;
      return;
    case "word":
      addUnparsed(ctx, token.word);
      return;
  }
}

function applyRange(ctx: ParseContext, token: Extract<Token, { kind: "range" }>): void {
  if (token.aKey !== token.bKey) {
    ctx.warnings.push(`Range ${token.raw} crosses projects; each code was read on its own.`);
    applyRef(ctx, { key: token.aKey, number: token.aNum, raw: token.raw, spaced: token.aSpaced });
    applyRef(ctx, { key: token.bKey, number: token.bNum, raw: token.raw, spaced: token.bSpaced });
    return;
  }
  if (token.aNum > token.bNum) {
    ctx.warnings.push(`Range ${token.raw} runs backwards; only its endpoints were read.`);
    applyRef(ctx, { key: token.aKey, number: token.aNum, raw: token.raw, spaced: token.aSpaced });
    applyRef(ctx, { key: token.bKey, number: token.bNum, raw: token.raw, spaced: token.bSpaced });
    return;
  }

  const last = Math.min(token.bNum, token.aNum + MAX_WORK_QUEUE_ITEMS - 1);
  for (let number = token.aNum; number <= last; number++) {
    applyRef(ctx, { key: token.aKey, number, raw: token.raw, spaced: token.aSpaced });
  }
  if (last < token.bNum) {
    ctx.warnings.push(`Range ${token.raw} was truncated to ${String(MAX_WORK_QUEUE_ITEMS)} items.`);
  }
}

interface CodeReference {
  readonly key: string;
  readonly number: number;
  readonly raw: string;
  /** Whether key and number were separated by something other than a hyphen. */
  readonly spaced: boolean;
}

function applyRef(ctx: ParseContext, { key, number, raw, spaced }: CodeReference): void {
  const projectKey = key.toUpperCase();
  if (!ctx.knownKeys.has(projectKey)) {
    if (spaced) {
      addUnparsed(ctx, key);
    } else {
      addUnknownKey(ctx, projectKey);
    }
    return;
  }
  if (number < MIN_ITEM_NUMBER) {
    ctx.warnings.push(`Ignored ${raw}: work items are numbered from ${String(MIN_ITEM_NUMBER)}.`);
    return;
  }
  const item: WorkQueueItem = { key: projectKey, number, raw };
  if (ctx.excluding) {
    ctx.excluded.push(item);
  } else {
    ctx.selected.push(item);
  }
}

function addUnknownKey(ctx: ParseContext, key: string): void {
  if (ctx.unknown.has(key)) return;
  ctx.unknown.set(key, { key, suggestions: suggestProjectKeys(key, ctx.knownProjects) });
}

function addUnparsed(ctx: ParseContext, word: string): void {
  const lower = word.toLowerCase();
  if (STOPWORDS.has(lower)) return;
  ctx.excluding = false;
  if (!ctx.unparsed.has(lower)) {
    ctx.unparsed.set(lower, word);
  }
}

function itemId(item: WorkQueueItem): string {
  return `${item.key}-${String(item.number)}`;
}

function finalize(ctx: ParseContext): WorkQueueParseResult {
  const selectedIds = new Set(ctx.selected.map(itemId));
  const excludedIds = new Set(ctx.excluded.map(itemId));
  const emitted = new Set<string>();
  const duplicates = new Set<string>();
  const items: WorkQueueItem[] = [];

  for (const item of ctx.selected) {
    const id = itemId(item);
    if (emitted.has(id)) {
      duplicates.add(id);
      continue;
    }
    emitted.add(id);
    if (excludedIds.has(id)) continue;
    items.push(item);
  }

  for (const id of duplicates) {
    ctx.warnings.push(`${id} was listed more than once; kept one.`);
  }
  for (const id of excludedIds) {
    if (!selectedIds.has(id)) {
      ctx.warnings.push(`${id} was excluded but was not selected.`);
    }
  }

  if (items.length > MAX_WORK_QUEUE_ITEMS) {
    ctx.warnings.push(
      `Kept the first ${String(MAX_WORK_QUEUE_ITEMS)} items; ${String(items.length - MAX_WORK_QUEUE_ITEMS)} dropped.`,
    );
  }

  return {
    items: items.slice(0, MAX_WORK_QUEUE_ITEMS),
    unknownKeys: [...ctx.unknown.values()],
    unparsed: [...ctx.unparsed.values()],
    warnings: ctx.warnings,
  };
}
