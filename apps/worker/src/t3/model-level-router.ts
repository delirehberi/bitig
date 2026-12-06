import { type AiRouterApiStyle, type RunLevel, RunProfileConfidenceSchema, sortRunLevels } from "@bitig/core";
import type { RunProfileSuggestionFailure } from "./router";
import { extractRawRouterPayload, isPlainRecord, resolveClefModelSelector } from "./router-payload";

/** Most models sent in one router request; a host catalog is usually far smaller. */
export const MODEL_LEVEL_ROUTER_MAX_MODELS = 40;
/** Clef `choice` questions need at least two options. */
const CLEF_MIN_CHOICE_OPTIONS = 2;

const SYSTEM_PROMPT = [
  "You map AI coding models to an organisation's run levels.",
  "Each run level has a key and a description of the tasks it is for. Levels are listed from cheapest to strongest.",
  "For every model in the input, choose the level whose tasks the model handles well at a sensible cost:",
  "small, fast models go to lower levels and the most capable models go to higher ones.",
  "Give a confidence between 0 and 1 for each choice. Respond strictly with JSON matching the provided JSON schema.",
].join("\n");

const CLEF_INSTRUCTIONS =
  "Choose the organisation run level whose tasks this AI coding model handles well at a sensible cost. Small, fast models fit lower levels; the most capable models fit higher ones.";

/** A catalog model the router is asked about. Only public catalog data, never tokens or task content. */
export interface ModelLevelRouterModel {
  readonly providerInstanceId: string;
  readonly model: string;
  readonly driverKind?: string | undefined;
  readonly label?: string | undefined;
  /** Effort values the model offers, which hint at its reasoning depth. */
  readonly efforts?: readonly string[] | undefined;
}

export interface ModelLevelRouterContext {
  readonly levels: readonly RunLevel[];
  readonly signal?: AbortSignal | undefined;
}

export interface ModelLevelSuggestion {
  readonly providerInstanceId: string;
  readonly model: string;
  readonly levelKey: string;
  readonly confidence: number;
}

export type ModelLevelSuggestionOutcome =
  | { readonly ok: true; readonly suggestions: ModelLevelSuggestion[] }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

export type PreparedModelLevelRequestResult =
  | {
      readonly ok: true;
      readonly request: {
        readonly body: unknown;
        readonly parse: (json: unknown, minConfidence: number) => ModelLevelSuggestionOutcome;
      };
    }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

/** A short reference per model (`m1`, `m2`, …), so the answer does not have to repeat long IDs. */
function referenceModels(models: readonly ModelLevelRouterModel[]): Map<string, ModelLevelRouterModel> {
  return new Map(
    models.slice(0, MODEL_LEVEL_ROUTER_MAX_MODELS).map((model, index) => [`m${String(index + 1)}`, model]),
  );
}

function routerState(refs: ReadonlyMap<string, ModelLevelRouterModel>) {
  return {
    models: [...refs].map(([ref, model]) => ({
      ref,
      provider: model.providerInstanceId,
      ...(model.driverKind ? { driver: model.driverKind } : {}),
      model: model.model,
      ...(model.label ? { label: model.label } : {}),
      ...(model.efforts && model.efforts.length > 0 ? { efforts: [...model.efforts] } : {}),
    })),
  };
}

/** One model's level as the router sent it, not validated yet. */
interface RouterAnswer {
  readonly ref: unknown;
  readonly level: unknown;
  readonly confidence: unknown;
}

/** Collects one suggestion per known model with a known level and enough confidence; drops the rest. */
function collectSuggestions(
  answers: readonly RouterAnswer[],
  refs: ReadonlyMap<string, ModelLevelRouterModel>,
  levelKeys: ReadonlySet<string>,
  minConfidence: number,
): ModelLevelSuggestion[] {
  const byRef = new Map<string, ModelLevelSuggestion>();
  for (const answer of answers) {
    const model = typeof answer.ref === "string" ? refs.get(answer.ref) : undefined;
    const levelKey = typeof answer.level === "string" ? answer.level.trim().toLowerCase() : "";
    const confidence = RunProfileConfidenceSchema.safeParse(answer.confidence);
    if (!model || byRef.has(String(answer.ref)) || !levelKeys.has(levelKey)) continue;
    if (!confidence.success || confidence.data < minConfidence) continue;
    byRef.set(String(answer.ref), {
      providerInstanceId: model.providerInstanceId,
      model: model.model,
      levelKey,
      confidence: confidence.data,
    });
  }
  return [...byRef.values()];
}

/** JSON schema of the chat answer: one assignment per model reference. */
function chatAnswerSchema(refs: readonly string[], levelKeys: readonly string[]) {
  return {
    type: "object",
    properties: {
      assignments: {
        type: "array",
        items: {
          type: "object",
          properties: {
            ref: { type: "string", enum: refs },
            level: { type: "string", enum: levelKeys },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
          required: ["ref", "level", "confidence"],
          additionalProperties: false,
        },
      },
    },
    required: ["assignments"],
    additionalProperties: false,
  };
}

/** The assignments of a chat answer, or `undefined` when the response does not hold any. */
function readChatAnswers(json: unknown, apiStyle: AiRouterApiStyle): RouterAnswer[] | undefined {
  let payload: unknown;
  try {
    payload = extractRawRouterPayload(json, apiStyle);
  } catch {
    return undefined;
  }
  if (!isPlainRecord(payload) || !Array.isArray(payload.assignments)) return undefined;
  return payload.assignments
    .filter(isPlainRecord)
    .map(({ ref, level, confidence }) => ({ ref, level, confidence }));
}

function prepareChatRequest(
  apiStyle: AiRouterApiStyle,
  routerModel: string,
  refs: ReadonlyMap<string, ModelLevelRouterModel>,
  levels: readonly RunLevel[],
): PreparedModelLevelRequestResult {
  const levelKeys = levels.map((level) => level.key);
  const schema = chatAnswerSchema([...refs.keys()], levelKeys);
  const rubric = levels.map((level, index) => `${String(index + 1)}. "${level.key}" — ${level.label}: ${level.description}`);
  const messages = [
    { role: "system", content: [SYSTEM_PROMPT, "", "Organisation Run Levels (in order):", ...rubric].join("\n") },
    { role: "user", content: JSON.stringify(routerState(refs)) },
  ];
  const body =
    apiStyle === "cloudflare-run"
      ? { messages, response_format: { type: "json_schema", json_schema: schema } }
      : {
          model: routerModel,
          messages,
          response_format: { type: "json_schema", json_schema: { name: "model_levels", strict: true, schema } },
        };
  const allowed = new Set(levelKeys);
  return {
    ok: true,
    request: {
      body,
      parse: (json, minConfidence) => {
        const answers = readChatAnswers(json, apiStyle);
        return answers
          ? { ok: true, suggestions: collectSuggestions(answers, refs, allowed, minConfidence) }
          : { ok: false, failure: { reason: "bad_response_shape" } };
      },
    },
  };
}

function prepareClefRequest(
  routerModel: string,
  refs: ReadonlyMap<string, ModelLevelRouterModel>,
  levels: readonly RunLevel[],
): PreparedModelLevelRequestResult {
  const selector = resolveClefModelSelector(routerModel);
  if (!selector) {
    return { ok: false, failure: { reason: "invalid_endpoint" } };
  }
  if (levels.length < CLEF_MIN_CHOICE_OPTIONS) {
    return { ok: false, failure: { reason: "no_run_levels" } };
  }
  const criteria = Object.fromEntries(levels.map((level) => [level.key, `${level.label}: ${level.description}`]));
  const questions = Object.fromEntries(
    [...refs.keys()].map((ref) => [
      ref,
      { type: "choice", instructions: `${CLEF_INSTRUCTIONS} The model is "${ref}" in the state.`, criteria },
    ]),
  );
  const allowed = new Set(levels.map((level) => level.key));
  return {
    ok: true,
    request: {
      body: { model: selector, state: routerState(refs), questions },
      parse: (json, minConfidence) => {
        if (!isPlainRecord(json) || json.success === false) {
          return { ok: false, failure: { reason: "bad_response_shape" } };
        }
        const payload = isPlainRecord(json.result) && "answers" in json.result ? json.result : json;
        if (!isPlainRecord(payload.answers)) {
          return { ok: false, failure: { reason: "bad_response_shape" } };
        }
        const answers = Object.entries(payload.answers)
          .filter((entry): entry is [string, Record<string, unknown>] => isPlainRecord(entry[1]))
          .map(([ref, answer]) => ({ ref, level: answer.choice, confidence: answer.confidence }));
        return { ok: true, suggestions: collectSuggestions(answers, refs, allowed, minConfidence) };
      },
    },
  };
}

/**
 * Builds the request that asks the org's AI router (BIT-188) to place catalog models on its run levels
 * (BIT-296), and the parser for its answer. One request covers up to `MODEL_LEVEL_ROUTER_MAX_MODELS`
 * models. Answers for unknown models or levels, repeats, and answers below `minConfidence` are dropped,
 * so those models stay without a level.
 */
export function prepareModelLevelRequest(args: {
  readonly apiStyle: AiRouterApiStyle;
  readonly model: string;
  readonly models: readonly ModelLevelRouterModel[];
  readonly levels: readonly RunLevel[];
}): PreparedModelLevelRequestResult {
  const levels = sortRunLevels(args.levels);
  if (levels.length === 0) {
    return { ok: false, failure: { reason: "no_run_levels" } };
  }
  const refs = referenceModels(args.models);
  return args.apiStyle === "cloudflare-clef"
    ? prepareClefRequest(args.model.trim(), refs, levels)
    : prepareChatRequest(args.apiStyle, args.model.trim(), refs, levels);
}
