import { stripProjectT3PromptHeader } from "./project-prompt";
import {
  PROJECT_T3_SHORT_TITLE_MAX_CHARS,
  PROJECT_T3_SHORT_TITLE_MAX_WORDS,
  PROJECT_T3_THREAD_TITLE_MAX,
} from "./project-thread";
import { ELLIPSIS } from "./text";

/** The thread title: the prompt's first non-empty line, cut to `PROJECT_T3_THREAD_TITLE_MAX`. */
export function buildProjectT3ThreadTitle(prompt: string): string {
  const firstLine =
    prompt
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  const line = firstLine || "Project message";
  return line.length <= PROJECT_T3_THREAD_TITLE_MAX
    ? line
    : `${line.slice(0, PROJECT_T3_THREAD_TITLE_MAX - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

const GENERIC_CONVERSATION_OPENERS: ReadonlySet<string> = new Set([
  "hi",
  "hello",
  "hey",
  "yo",
  "help",
  "question",
  "project message",
  "ping",
]);

const CONVERSATION_TITLE_LEAD_IN_PATTERNS: readonly RegExp[] = [
  /^(?:hey|hi|hello)\b[,!.\s:-]*/i,
  /^(?:can|could|would|will)\s+(?:you|we)\s+(?:please\s+)?(?:help\s+(?:me|us)\s+(?:to\s+|with\s+)?)?/i,
  /^(?:please\s+)?help\s+(?:me|us)\s+(?:to\s+|with\s+)?/i,
  /^(?:i\s+(?:want|need|would\s+like)|i'd\s+like|we\s+(?:want|need|should)|let's|let\s+us)\s+(?:to\s+)?/i,
  /^please\s+/i,
];

const TRAILING_TITLE_STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "how",
  "if",
  "in",
  "into",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "whether",
  "which",
  "with",
]);

function extractFirstCleanTitleLine(raw: string): string {
  const withoutHeader = stripProjectT3PromptHeader(raw).replace(/```[\s\S]*?```/g, " ");
  for (const rawLine of withoutHeader.split("\n")) {
    const cleaned = rawLine
      .trim()
      .replace(/^(?:#+\s+|[-*+>]\s+|\d+\.\s+)/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]+/g, "")
      .replace(/\u2026+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (/[a-zA-Z0-9\u00C0-\u024F]/u.test(cleaned)) {
      return cleaned;
    }
  }
  return "";
}

const DEFAULT_SHORT_TITLE = "Project message";
const MIN_CLAUSE_WORDS = 3;

function countWords(text: string): number {
  return text.split(/\s+/).length;
}

/** The person's opening prompt, or the assistant's reply when the prompt is empty or just a greeting. */
function pickTitleCandidate(promptOrTitle: string, assistantReply: string | undefined): string {
  const fromPrompt = extractFirstCleanTitleLine(promptOrTitle);
  const normalizedPrompt = fromPrompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const fromAssistant = assistantReply ? extractFirstCleanTitleLine(assistantReply) : "";
  const isGenericPrompt = !fromPrompt || GENERIC_CONVERSATION_OPENERS.has(normalizedPrompt);
  return isGenericPrompt && fromAssistant ? fromAssistant : fromPrompt || fromAssistant;
}

function stripTitleLeadIns(candidate: string): string {
  let stripped = candidate;
  for (const pattern of CONVERSATION_TITLE_LEAD_IN_PATTERNS) {
    const next = stripped.replace(pattern, "").trim();
    if (next && countWords(next) >= 2) {
      stripped = next;
    }
  }
  return stripped;
}

function keepFirstTitleClause(candidate: string): string {
  const firstClause = candidate.split(/(?:[.!?;]\s+|\s+[—–-]\s+)/)[0]?.trim() ?? "";
  return firstClause && countWords(firstClause) >= MIN_CLAUSE_WORDS ? firstClause : candidate;
}

function trimTrailingPunctuation(text: string): string {
  return text.replace(/[,:;?.!-]+$/g, "");
}

function isTrailingStopWord(word: string | undefined): boolean {
  const tail = (word ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return !tail || TRAILING_TITLE_STOP_WORDS.has(tail);
}

/** Cuts a title to `PROJECT_T3_SHORT_TITLE_MAX_WORDS` words, without ending on a stop word. */
function limitTitleWords(candidate: string): string {
  const words = candidate.split(/\s+/).filter((word) => word.length > 0);
  if (words.length <= PROJECT_T3_SHORT_TITLE_MAX_WORDS) {
    return words
      .join(" ")
      .replace(/[,:;-]+$/g, "")
      .trim();
  }
  const kept = words.slice(0, PROJECT_T3_SHORT_TITLE_MAX_WORDS);
  while (kept.length > MIN_CLAUSE_WORDS && isTrailingStopWord(kept.at(-1))) {
    kept.pop();
  }
  return trimTrailingPunctuation(kept.join(" ")).trim();
}

/**
 * Derives a readable 3–6 word title after the first assistant reply arrives (#BIT-273).
 * Uses the person's opening prompt (falling back to the assistant's reply when the prompt is just
 * a greeting), strips conversational filler, and keeps already-short prompts intact.
 */
export function deriveProjectT3ShortTitle(input: {
  readonly promptOrTitle: string;
  readonly assistantReply?: string | undefined;
}): string {
  const candidate = pickTitleCandidate(input.promptOrTitle, input.assistantReply);
  const stripped = stripTitleLeadIns(candidate);
  let result = limitTitleWords(keepFirstTitleClause(stripped));
  if (stripped !== candidate) {
    result = `${result.charAt(0).toUpperCase()}${result.slice(1)}`;
  }
  if (!result) {
    return DEFAULT_SHORT_TITLE;
  }
  return result.length <= PROJECT_T3_SHORT_TITLE_MAX_CHARS
    ? result
    : `${result.slice(0, PROJECT_T3_SHORT_TITLE_MAX_CHARS - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}
