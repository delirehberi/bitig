import { type ClefModelSelector, isPlainRecord } from "../router-payload";
import { RunProfileConfidenceSchema, RunProfileReasonSchema, sortRunLevels } from "@bitig/core";
import { buildRouterRequest, sanitizeRouterState } from "./request";
import {
  DEFAULT_ROUTER_MIN_CONFIDENCE,
  failed,
  type RunProfileRouterContext,
  type RunProfileRouterTaskInput,
  type RunProfileSuggestionOutcome,
} from "./types";
import { omitUndefined } from "../records";
import { invalidField, readEffort, readLevelKey } from "./suggestion";

/** Question ids sent to Clef; answers come back under the same ids. */
const CLEF_LEVEL_QUESTION_ID = "level";
const CLEF_EFFORT_QUESTION_ID = "effort";
/** Clef `choice` questions need at least two options. */
const CLEF_MIN_CHOICE_OPTIONS = 2;
const CLEF_LEVEL_INSTRUCTIONS =
  "Choose the organisation run level that best fits the software engineering task described in the state. Prefer the cheapest level that can complete the task reliably.";
const CLEF_EFFORT_INSTRUCTIONS =
  "Choose how much reasoning effort the software engineering task described in the state needs.";
const CLEF_EFFORT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  low: "Simple, well-scoped work that needs little reasoning.",
  medium: "Typical work with some ambiguity or several moving parts.",
  high: "Hard, ambiguous or risky work that needs deep reasoning.",
};
const PERCENT = 100;

export interface BuiltClefRequest {
  readonly body: {
    readonly model: ClefModelSelector;
    readonly state: unknown;
    readonly questions: Record<string, unknown>;
  };
  readonly allowedLevels: ReadonlySet<string>;
  readonly allowedEffortsByLevel: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * Builds a request for the Clef decision-model API (#BIT-210). Clef answers typed questions rather
 * than chat prompts, so the level (and, when the levels offer 2+ efforts, the effort) are two
 * `choice` questions over the task state. Returns null when fewer than two levels are configured,
 * because a `choice` question needs at least two options.
 */
export function buildClefRequest(
  task: RunProfileRouterTaskInput,
  context: RunProfileRouterContext,
  selector: ClefModelSelector,
): BuiltClefRequest | null {
  // Reuse the level and per-level effort derivation shared with the chat-style routers.
  const chat = buildRouterRequest(task, context);
  if (!chat || chat.allowedLevels.size < CLEF_MIN_CHOICE_OPTIONS) {
    return null;
  }

  const levelCriteria: Record<string, string> = {};
  for (const level of sortRunLevels(context.levels)) {
    levelCriteria[level.key] = `${level.label}: ${level.description}`;
  }

  const efforts = new Set<string>();
  for (const levelEfforts of chat.allowedEffortsByLevel.values()) {
    for (const effort of levelEfforts) {
      efforts.add(effort);
    }
  }

  const questions: Record<string, unknown> = {
    [CLEF_LEVEL_QUESTION_ID]: {
      type: "choice",
      instructions: CLEF_LEVEL_INSTRUCTIONS,
      criteria: levelCriteria,
    },
  };
  if (efforts.size >= CLEF_MIN_CHOICE_OPTIONS) {
    questions[CLEF_EFFORT_QUESTION_ID] = {
      type: "choice",
      instructions: CLEF_EFFORT_INSTRUCTIONS,
      criteria: Object.fromEntries(
        [...efforts].map((effort) => [effort, CLEF_EFFORT_DESCRIPTIONS[effort] ?? null]),
      ),
    };
  }

  return {
    body: { model: selector, state: sanitizeRouterState(task, context), questions },
    allowedLevels: chat.allowedLevels,
    allowedEffortsByLevel: chat.allowedEffortsByLevel,
  };
}

function isChoiceAnswer(answer: unknown): answer is Record<string, unknown> {
  return isPlainRecord(answer) && answer.type === "choice";
}

/** The answers of a Clef response, with or without the Cloudflare REST envelope. */
function clefAnswers(raw: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(raw) || raw.success === false) return undefined;
  const payload = isPlainRecord(raw.result) && "answers" in raw.result ? raw.result : raw;
  return isPlainRecord(payload.answers) ? payload.answers : undefined;
}

/** The probability Clef gave the chosen level, under the answer's own spelling or the level key. */
function choiceProbability(answer: Record<string, unknown>, levelKey: string): number | undefined {
  const probabilities = isPlainRecord(answer.probabilities) ? answer.probabilities : {};
  const probability = probabilities[String(answer.choice)] ?? probabilities[levelKey];
  return typeof probability === "number" && Number.isFinite(probability) ? probability : undefined;
}

function clefSuggestion(choice: {
  readonly level: string;
  readonly effort: string | undefined;
  readonly confidence: number;
  readonly probability: number;
}): RunProfileSuggestionOutcome {
  const { level, effort, confidence } = choice;
  const percent = String(Math.round(choice.probability * PERCENT));
  const effortNote = effort !== undefined ? `, effort ${effort}` : "";
  const reason = RunProfileReasonSchema.safeParse(
    `Router chose "${level}" (${percent}% probability)${effortNote}`,
  ).data;
  if (reason === undefined) return invalidField("reason");
  return {
    ok: true,
    suggestion: { level, ...omitUndefined({ effort }), touches: [], parallelSafe: false, reason, confidence },
  };
}

/**
 * Turns a Clef response (`{ answers: { level: { choice, probabilities, confidence }, effort? } }`,
 * optionally wrapped in the Cloudflare REST envelope `{ success, result }`) into a suggestion.
 * Clef cannot write free text, so `touches` is empty, `parallelSafe` is false and `reason` is
 * generated from the model's own probabilities (never naming a model).
 */
export function validateClefResponse(
  raw: unknown,
  built: BuiltClefRequest,
  minConfidence = DEFAULT_ROUTER_MIN_CONFIDENCE,
): RunProfileSuggestionOutcome {
  const answers = clefAnswers(raw);
  const levelAnswer = answers?.[CLEF_LEVEL_QUESTION_ID];
  if (!answers || !isChoiceAnswer(levelAnswer)) {
    return failed({ reason: "bad_response_shape" });
  }
  const level = readLevelKey(levelAnswer.choice, built.allowedLevels);
  if (level === undefined) return invalidField("level");

  const confidence = RunProfileConfidenceSchema.safeParse(levelAnswer.confidence).data;
  if (confidence === undefined) return invalidField("confidence");
  if (confidence < minConfidence) {
    return failed({ reason: "low_confidence", confidence });
  }

  // An effort the chosen level does not offer is dropped; the level suggestion is still useful.
  const effortAnswer = answers[CLEF_EFFORT_QUESTION_ID];
  const effort = isChoiceAnswer(effortAnswer)
    ? readEffort(effortAnswer.choice, built.allowedEffortsByLevel.get(level))
    : undefined;
  return clefSuggestion({
    level,
    effort,
    confidence,
    probability: choiceProbability(levelAnswer, level) ?? confidence,
  });
}
