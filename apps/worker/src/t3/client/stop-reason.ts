import {
  isProviderEntityNotFoundMessage,
  T3_STOP_REASON_MAX,
  type T3AllowedMcpTool,
  type T3ThreadSummary,
} from "@bitig/core";

export const STOP_REASON_TAIL_WINDOW = 30;
const STOP_REASON_MAX_PAGES = 5;

function formatStopItemReason(rec: Record<string, unknown>): string | undefined {
  const title = typeof rec.title === "string" ? rec.title.trim() : "";
  const text = typeof rec.text === "string" ? rec.text.trim() : "";
  if (!title && !text) return undefined;
  const combined =
    !title || text === title || text.startsWith(title)
      ? text || title
      : !text || title.startsWith(text)
        ? title
        : `${title}: ${text}`;
  const singleLine = combined.replace(/\s+/g, " ").trim();
  if (!singleLine) return undefined;
  return singleLine.length <= T3_STOP_REASON_MAX
    ? singleLine
    : `${singleLine.slice(0, T3_STOP_REASON_MAX - 1).trimEnd()}\u2026`;
}

/** Items that only report how a turn ended; any other item after the user message means the turn did work. */
export const TURN_OUTCOME_ITEM_TYPES: ReadonlySet<string> = new Set([
  "assistant_message",
  "error",
  "system_notice",
  "checkpoint",
  "reasoning",
]);

function itemRecords(rawItems: unknown): Record<string, unknown>[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
}

/** The items after the last `user_message`, and whether that message is among `items`. */
export function latestTurnOf(rawItems: unknown): { items: Record<string, unknown>[]; startsWithUserMessage: boolean } {
  const records = itemRecords(rawItems);
  const lastUserIndex = records.findLastIndex((record) => record.type === "user_message");
  return { items: records.slice(lastUserIndex + 1), startsWithUserMessage: lastUserIndex >= 0 };
}

/**
 * The provider `NOT_FOUND` message a turn ended on, if that is its last message (#BIT-336). T3 reports
 * such a turn as `completed`, with the error as the assistant's reply.
 */
export function parseTurnEntityNotFound(rawItems: unknown): string | undefined {
  const last = latestTurnOf(rawItems).items.findLast(
    (record) => record.type === "assistant_message" || record.type === "error",
  );
  const text = typeof last?.text === "string" ? last.text.trim() : "";
  return isProviderEntityNotFoundMessage(text) ? text : undefined;
}

/**
 * Extracts why a T3 thread stopped or failed from `t3_thread_read` `items[]` (#BIT-132).
 * Scans the latest turn (after the last `user_message`) for `error` or `system_notice` items
 * (such as model usage limits, credit exhaustion, or terminal runtime errors) and falls back
 * to a short final assistant message when present.
 */
export function parseThreadStopReason(rawItems: unknown): string | undefined {
  const latestTurn = latestTurnOf(rawItems).items;

  let errorReason: string | undefined;
  let noticeReason: string | undefined;
  let assistantReason: string | undefined;

  for (const rec of latestTurn) {
    const type = typeof rec.type === "string" ? rec.type : "";
    if (type === "error") {
      const formatted = formatStopItemReason(rec);
      if (formatted) errorReason = formatted;
    } else if (type === "system_notice") {
      const formatted = formatStopItemReason(rec);
      if (formatted) noticeReason = formatted;
    } else if (type === "assistant_message") {
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (text.length > 0 && text.length <= 300) {
        assistantReason = text.replace(/\s+/g, " ");
      }
    }
  }

  if (errorReason && noticeReason && !errorReason.includes(noticeReason) && !noticeReason.includes(errorReason)) {
    const combined = `${errorReason} \u2014 ${noticeReason}`;
    return combined.length <= T3_STOP_REASON_MAX
      ? combined
      : `${combined.slice(0, T3_STOP_REASON_MAX - 1).trimEnd()}\u2026`;
  }
  return errorReason ?? noticeReason ?? assistantReason;
}

/** The end of a thread's activity timeline; empty when it cannot be read. */
export async function fetchActivityTail(
  callTool: (name: T3AllowedMcpTool, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  threadId: string,
  threadSummary: T3ThreadSummary | undefined,
): Promise<unknown[]> {
  const itemCount = threadSummary?.itemCount;
  let cursor =
    typeof itemCount === "number" && itemCount > STOP_REASON_TAIL_WINDOW
      ? Math.max(0, itemCount - STOP_REASON_TAIL_WINDOW - 1)
      : undefined;
  const collected: unknown[] = [];

  for (let page = 0; page < STOP_REASON_MAX_PAGES; page++) {
    const payload = await callTool("t3_thread_read", {
      threadId,
      view: "activity",
      limit: STOP_REASON_TAIL_WINDOW,
      runLimit: 1,
      ...(cursor !== undefined ? { afterPosition: cursor } : {}),
    }).catch((): Record<string, unknown> => ({}));

    const pageItems: unknown[] = Array.isArray(payload.items) ? (payload.items as unknown[]) : [];
    collected.push(...pageItems);

    const nextPos =
      typeof payload.nextPosition === "number" &&
      Number.isInteger(payload.nextPosition) &&
      payload.nextPosition >= 0
        ? payload.nextPosition
        : undefined;
    const advanced = nextPos !== undefined && nextPos !== cursor;
    cursor = nextPos;
    if (payload.hasMore !== true || !advanced) {
      break;
    }
  }

  return collected;
}

export async function fetchStopReasonFromActivity(
  callTool: (name: T3AllowedMcpTool, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  threadId: string,
  threadSummary: T3ThreadSummary | undefined,
  fallbackItems: unknown,
): Promise<string | undefined> {
  const tail = await fetchActivityTail(callTool, threadId, threadSummary);
  return parseThreadStopReason(tail) ?? parseThreadStopReason(fallbackItems);
}
