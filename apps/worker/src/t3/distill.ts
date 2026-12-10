import { z } from "zod";
import {
  PROJECT_T3_DISTILL_SUMMARY_MAX,
  PROJECT_T3_PROPOSED_TASKS_MAX,
  type RunLevel,
  type T3ThreadMessage,
} from "@bitig/core";

/** Fenced code block language the agent must use for its distillation reply (#BIT-276). */
const DISTILL_RESULT_FENCE_LANGUAGE = "json";
/** Longest single decision or open question kept from a distillation reply (#BIT-276). */
const DISTILL_ITEM_MAX = 500;
/** Most decisions or open questions kept from a distillation reply (#BIT-276). */
const DISTILL_ITEMS_MAX = 50;

const DistillItemSchema = z
  .string()
  .trim()
  .min(1)
  .transform((text) => text.slice(0, DISTILL_ITEM_MAX));

/**
 * The JSON block the agent replies with. `requestedAt` echoes the pending request so a reply to an
 * older distill is never captured as the current one (#BIT-276).
 */
const DistillResultSchema = z.object({
  requestedAt: z.string().trim().min(1),
  summary: z
    .string()
    .trim()
    .min(1)
    .transform((text) => text.slice(0, PROJECT_T3_DISTILL_SUMMARY_MAX)),
  decisions: z.array(DistillItemSchema).max(DISTILL_ITEMS_MAX),
  openQuestions: z.array(DistillItemSchema).max(DISTILL_ITEMS_MAX),
  /** Read by `resolveTaskProposal`, so one bad task does not lose the summary (#BIT-395). */
  tasks: z.unknown(),
});

export type DistillResult = z.output<typeof DistillResultSchema>;

export interface DistillFollowUpInput {
  readonly requestedAt: string;
  readonly runLevels: readonly Pick<RunLevel, "key" | "description">[];
  /** Titles of the tasks this conversation already drafted. */
  readonly draftedTitles: readonly string[];
}

const TASK_SHAPE =
  '{"key": "api", "title": "...", "description": "...", "priority": "medium", "labels": ["..."], "parent": "umbrella", ' +
  '"dependsOn": ["schema", "BIT-12"], "runProfile": {"level": "...", "touches": ["src/api/**"], "parallelSafe": true, "reason": "..."}}';

/**
 * Builds the fixed follow-up sent to the thread when a person presses Distill (#BIT-276). The agent
 * only proposes tasks: in plan mode a Bitig write can wait on a permission Bitig cannot show (#BIT-395).
 */
export function buildDistillFollowUp({ requestedAt, runLevels, draftedTitles }: DistillFollowUpInput): string {
  const levels = runLevels.map((level) => `${level.key} (${level.description})`).join("; ");
  return [
    "Distill this conversation. Do not edit files, run commands or call any tool that writes: a person reviews the tasks you propose and Bitig creates them. " +
      "Answer with an ordinary message now. Do not submit a plan for approval, leave plan mode or ask a question.",
    "",
    `Reply with exactly one fenced \`\`\`${DISTILL_RESULT_FENCE_LANGUAGE} block and nothing after it, shaped as {"requestedAt": "${requestedAt}", "summary": "...", "decisions": ["..."], "openQuestions": ["..."], "tasks": [${TASK_SHAPE}]}. Do not use code fences inside the JSON.`,
    "- summary: at most three sentences on what was decided and what is still open.",
    "- decisions: the concrete choices made in this conversation.",
    "- openQuestions: the questions still unresolved.",
    `- tasks: every idea that is not a Bitig task yet, at most ${String(PROJECT_T3_PROPOSED_TASKS_MAX)}, with short descriptions; [] when there are none. key is a short name unique in this list. ` +
      "parent and dependsOn name other keys in this list or existing tasks of this project by code. Only key and title are required.",
    ...(levels ? [`- runProfile.level: one of ${levels}.`] : []),
    ...(draftedTitles.length > 0
      ? [`- Already drafted from this conversation, so leave these out: ${JSON.stringify(draftedTitles)}.`]
      : []),
  ].join("\n");
}

const FENCED_RESULT_PATTERN = new RegExp("```" + DISTILL_RESULT_FENCE_LANGUAGE + "\\s*([\\s\\S]*?)```", "gu");

/**
 * Finds the fenced JSON reply to a pending request among the thread's messages. Returns `undefined`
 * until the agent has replied, or when no block matching `schema` echoes this request's timestamp.
 */
export function findFencedReply<Result extends { readonly requestedAt: string }>(
  messages: readonly T3ThreadMessage[],
  requestedAt: string,
  schema: z.ZodType<Result>,
): Result | undefined {
  for (const message of messages) {
    // A reply in plan mode can arrive as a proposed plan document, so `plan` counts as the agent's own text.
    if (message.role !== "assistant" && message.role !== "plan") continue;
    for (const match of message.text.matchAll(FENCED_RESULT_PATTERN)) {
      const body = match[1];
      if (body === undefined) continue;
      const parsed = parseReplyJson(body, schema);
      if (parsed?.requestedAt === requestedAt) {
        return parsed;
      }
    }
  }
  return undefined;
}

/** Finds the distillation reply for a pending request. */
export function extractDistillResult(
  messages: readonly T3ThreadMessage[],
  requestedAt: string,
): DistillResult | undefined {
  return findFencedReply(messages, requestedAt, DistillResultSchema);
}

function parseReplyJson<Result>(body: string, schema: z.ZodType<Result>): Result | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    // A fenced block that is not JSON is ordinary prose or code, not a reply to a request.
    return undefined;
  }
  const result = schema.safeParse(raw);
  return result.success ? result.data : undefined;
}
