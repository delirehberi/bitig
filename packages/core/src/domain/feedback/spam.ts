/**
 * Spam scoring heuristics for feedback submissions (#BIT-174).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
import {
  FEEDBACK_SPAM_HIGH_LINK_COUNT,
  FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD,
} from "./constants";
import type {
  SpamScoreBreakdown,
  SpamScoreFormConfig,
  SpamScoreSubmissionInput,
} from "./types";

const URL_LINK_REGEX =
  /\b(?:https?:\/\/|www\.)[^\s<>()"']+/gi;

/**
 * Counts HTTP(S) and `www.` links in text.
 */
export function countFeedbackLinks(text: string): number {
  const matches = text.match(URL_LINK_REGEX);
  return matches ? matches.length : 0;
}

/** 1. Long run of identical characters (e.g. "aaaaaaaaaaaa" >= 12 chars). */
function scoreCharacterRun(combined: string): number {
  return /(.)\1{11,}/u.test(combined) ? 60 : 0;
}

/** 2. Title and body are identical (when non-trivial length). */
function scoreTitleBodyEcho(normTitle: string, normBody: string): number {
  return normTitle.length >= 10 && normTitle === normBody ? 50 : 0;
}

/** 3. Repeated lines in body (3+ identical non-empty lines). */
function scoreDuplicateLines(normBody: string): number {
  const lines = normBody
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 4);
  if (lines.length < 3) return 0;

  const lineCounts = new Map<string, number>();
  for (const line of lines) {
    lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1);
  }
  const maxDuplicateLines = Math.max(...lineCounts.values());
  if (maxDuplicateLines >= 3) return 100;
  if (maxDuplicateLines >= 2 && lines.length <= 4) return 50;
  return 0;
}

function longestIdenticalRun(words: readonly string[]): number {
  let consecutive = 1;
  let maxConsecutive = 1;
  for (let i = 1; i < words.length; i++) {
    consecutive = words[i] === words[i - 1] ? consecutive + 1 : 1;
    maxConsecutive = Math.max(maxConsecutive, consecutive);
  }
  return maxConsecutive;
}

/** Consecutive identical words (e.g. "buy buy buy buy"). */
function scoreConsecutiveWords(words: readonly string[]): number {
  const maxConsecutive = longestIdenticalRun(words);
  if (maxConsecutive >= 4) return 100;
  if (maxConsecutive >= 3) return 50;
  return 0;
}

/** Low unique-word ratio over a longer message. */
function scoreUniqueWordRatio(words: readonly string[]): number {
  const uniqueRatio = new Set(words).size / words.length;
  if (words.length >= 12 && uniqueRatio <= 0.25) return 100;
  if (words.length >= 8 && uniqueRatio <= 0.35) return 60;
  return 0;
}

/** 4. Repeated words or phrases. */
function scoreWordFlooding(combined: string): number {
  const words = combined
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ""))
    .filter((w) => w.length >= 3);
  if (words.length < 6) return 0;
  return scoreConsecutiveWords(words) + scoreUniqueWordRatio(words);
}

function detectRepeatedText(title: string, body: string): { score: number; repeated: boolean } {
  const combined = `${title}\n${body}`;
  const normTitle = title.trim().toLowerCase();
  const normBody = body.trim().toLowerCase();

  const score =
    scoreCharacterRun(combined) +
    scoreTitleBodyEcho(normTitle, normBody) +
    scoreDuplicateLines(normBody) +
    scoreWordFlooding(combined);

  return { score, repeated: score > 0 };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function bannedWordPattern(needle: string): RegExp {
  // If the banned entry starts and ends with word characters, match on word boundaries;
  // otherwise fall back to substring match for phrases/domains with punctuation.
  const usesWordBoundaries = /^[a-z0-9].*[a-z0-9]$|^[a-z0-9]$/i.test(needle);
  return usesWordBoundaries
    ? new RegExp(`\\b${escapeRegExp(needle)}\\b`, "i")
    : new RegExp(escapeRegExp(needle), "i");
}

function findMatchedBannedWords(text: string, bannedWords: readonly string[]): string[] {
  if (bannedWords.length === 0) return [];
  const lowerText = text.toLowerCase();
  const matched: string[] = [];
  const seen = new Set<string>();

  for (const rawWord of bannedWords) {
    const needle = rawWord.trim().toLowerCase();
    if (needle.length === 0 || seen.has(needle)) continue;
    seen.add(needle);
    if (bannedWordPattern(needle).test(lowerText)) {
      matched.push(needle);
    }
  }
  return matched;
}

function scoreLinkCount(linkCount: number): number {
  if (linkCount >= FEEDBACK_SPAM_HIGH_LINK_COUNT) {
    return FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD + (linkCount - FEEDBACK_SPAM_HIGH_LINK_COUNT) * 25;
  }
  if (linkCount === 2) return 40;
  if (linkCount === 1) return 15;
  return 0;
}

function scoreBannedWordMatches(matchCount: number): number {
  return matchCount > 0 ? FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD + (matchCount - 1) * 50 : 0;
}

function configuredBannedWords(form: SpamScoreFormConfig | undefined): string[] {
  return [...(form?.bannedWords ?? []), ...(form?.fields?.bannedWords ?? [])];
}

/**
 * Computes a détaillé spam breakdown for a feedback submission against a form.
 */
export function evaluateFeedbackSpam(
  submission: SpamScoreSubmissionInput,
  form?: SpamScoreFormConfig,
): SpamScoreBreakdown {
  const combinedText = [submission.title, submission.body, submission.submitterName ?? ""]
    .filter((part) => part.length > 0)
    .join("\n");

  const linkCount = countFeedbackLinks(combinedText);
  const linkScore = scoreLinkCount(linkCount);

  const { score: repeatedScore, repeated } = detectRepeatedText(submission.title, submission.body);

  const matchedBannedWords = findMatchedBannedWords(combinedText, configuredBannedWords(form));
  const bannedScore = scoreBannedWordMatches(matchedBannedWords.length);

  const score = linkScore + repeatedScore + bannedScore;
  return {
    score,
    isSpam: score >= FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD,
    linkCount,
    repeatedText: repeated,
    matchedBannedWords,
  };
}

/**
 * Returns the numeric spam score for a feedback submission.
 * - 3+ links scores high (>= `FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD`, i.e. 100+).
 * - Repeated text (duplicate lines, word flooding, character runs) adds to the score.
 * - Any match in the form's `bannedWords` scores high (>= 100).
 */
export function spamScore(
  submission: SpamScoreSubmissionInput,
  form?: SpamScoreFormConfig,
): number {
  return evaluateFeedbackSpam(submission, form).score;
}

/**
 * Whether a numeric spam score exceeds the high-spam threshold.
 */
export function isHighSpamScore(score: number): boolean {
  return score >= FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD;
}
