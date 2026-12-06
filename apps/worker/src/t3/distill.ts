import { z } from "zod";
import {
  PROJECT_T3_DISTILL_SUMMARY_MAX,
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
export const DistillResultSchema = z.object({
  requestedAt: z.string().trim().min(1),
  summary: z
    .string()
    .trim()
    .min(1)
    .transform((text) => text.slice(0, PROJECT_T3_DISTILL_SUMMARY_MAX)),
  decisions: z.array(DistillItemSchema).max(DISTILL_ITEMS_MAX),
  openQuestions: z.array(DistillItemSchema).max(DISTILL_ITEMS_MAX),
});

export type DistillResult = z.output<typeof DistillResultSchema>;

/** Builds the fixed follow-up sent to the thread when a person presses Distill (#BIT-276). */
export function buildDistillFollowUp(input: { conversationId: string; requestedAt: string }): string {
  return [
    "Distill this conversation. Do not edit files.",
    "",
    `1. For every idea that is not yet a task, call \`add_task\` with \`sourceThreadId\` set to \`${input.conversationId}\`. Skip ideas that already exist as tasks. Drafts stay pending approval; do not start, complete, or delete tasks.`,
    `2. Then reply with exactly one fenced \`\`\`${DISTILL_RESULT_FENCE_LANGUAGE} block and nothing after it, shaped as {"requestedAt": "${input.requestedAt}", "summary": "...", "decisions": ["..."], "openQuestions": ["..."]}.`,
    "   - summary: at most three sentences on what was decided and what is still open.",
    "   - decisions: the concrete choices made in this conversation.",
    "   - openQuestions: the questions still unresolved.",
  ].join("\n");
}

const FENCED_RESULT_PATTERN = new RegExp("```" + DISTILL_RESULT_FENCE_LANGUAGE + "\\s*([\\s\\S]*?)```", "gu");

/**
 * Finds the distillation reply for a pending request among the thread's messages. Returns
 * `undefined` until the agent has replied, or when no block echoes this request's timestamp.
 */
export function extractDistillResult(
  messages: readonly T3ThreadMessage[],
  requestedAt: string,
): DistillResult | undefined {
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const match of message.text.matchAll(FENCED_RESULT_PATTERN)) {
      const body = match[1];
      if (body === undefined) continue;
      const parsed = parseDistillJson(body);
      if (parsed?.requestedAt === requestedAt) {
        return parsed;
      }
    }
  }
  return undefined;
}

function parseDistillJson(body: string): DistillResult | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    // A fenced block that is not JSON is ordinary prose or code, not a distillation reply.
    return undefined;
  }
  const result = DistillResultSchema.safeParse(raw);
  return result.success ? result.data : undefined;
}
