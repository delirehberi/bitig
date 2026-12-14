import { isProviderErrorMessage, T3_STOP_REASON_MAX, type T3ThreadSummary, type TurnEnd } from "@bitig/core";
import { parseThreadSummary } from "./thread-summary";
import type { T3CallTool } from "./session";
import { firstStringField, positionOrUndefined } from "../records";

const STOP_REASON_TAIL_WINDOW = 30;
const STOP_REASON_MAX_PAGES = 5;
const ASSISTANT_REASON_MAX = 300;

function truncateStopReason(reason: string): string {
  return reason.length <= T3_STOP_REASON_MAX ? reason : `${reason.slice(0, T3_STOP_REASON_MAX - 1).trimEnd()}…`;
}

/** Joins an item's title and text, unless one repeats the start of the other. */
function formatStopItemReason(rec: Record<string, unknown>): string | undefined {
  const title = firstStringField(rec, "title") ?? "";
  const text = firstStringField(rec, "text") ?? "";
  let combined = `${title}: ${text}`;
  if (text.startsWith(title)) combined = text;
  else if (title.startsWith(text)) combined = title;
  const singleLine = combined.replace(/\s+/g, " ").trim();
  return singleLine ? truncateStopReason(singleLine) : undefined;
}

/** A final assistant message counts as the reason only when it is short. */
function shortAssistantText(rec: Record<string, unknown>): string | undefined {
  const text = firstStringField(rec, "text") ?? "";
  return text.length > 0 && text.length <= ASSISTANT_REASON_MAX ? text.replace(/\s+/g, " ") : undefined;
}

/** The reason from the last item of `type` that has one. */
function lastReasonOf(
  items: readonly Record<string, unknown>[],
  type: string,
  format: (rec: Record<string, unknown>) => string | undefined,
): string | undefined {
  return items
    .filter((rec) => rec.type === type)
    .map(format)
    .findLast((reason) => reason !== undefined);
}

/** Items that only report how a turn ended; any other item after the user message means the turn did work. */
const TURN_OUTCOME_ITEM_TYPES: ReadonlySet<string> = new Set([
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
function latestTurnOf(rawItems: unknown): { items: Record<string, unknown>[]; startsWithUserMessage: boolean } {
  const records = itemRecords(rawItems);
  const lastUserIndex = records.findLastIndex((record) => record.type === "user_message");
  return { items: records.slice(lastUserIndex + 1), startsWithUserMessage: lastUserIndex >= 0 };
}

function isTurnOutcomeItem(record: Record<string, unknown>): boolean {
  return typeof record.type === "string" && TURN_OUTCOME_ITEM_TYPES.has(record.type);
}

/** The item's text when it is a provider error message and nothing else. */
function providerErrorText(record: Record<string, unknown>): string | undefined {
  const text = typeof record.text === "string" ? record.text.trim() : "";
  return isProviderErrorMessage(text) ? text : undefined;
}

/** Whether the item says how the turn went. Other notices, e.g. "context compacted", do not. */
function isTurnVerdict(record: Record<string, unknown>): boolean {
  if (record.type === "system_notice") return providerErrorText(record) !== undefined;
  return record.type === "assistant_message" || record.type === "error";
}

/**
 * The provider failure a turn ended on, if that is its last word: an `error` item with no work after it
 * (#BIT-459), or a reply or notice that is only a provider's error message, e.g. `NOT_FOUND` (#BIT-336)
 * or a usage limit (#BIT-421). T3 may report such a turn as `completed`.
 */
export function parseTurnProviderFailure(rawItems: unknown): string | undefined {
  const { items } = latestTurnOf(rawItems);
  const lastIndex = items.findLastIndex(isTurnVerdict);
  const last = items[lastIndex];
  if (!last) return undefined;
  const providerError = providerErrorText(last);
  if (providerError !== undefined || last.type !== "error") return providerError;
  const recovered = !items.slice(lastIndex + 1).every(isTurnOutcomeItem);
  return recovered ? undefined : formatStopItemReason(last);
}

/** How the latest turn ended (#BIT-459): its final provider failure, else its last assistant message. */
export function parseTurnEnd(rawItems: unknown): TurnEnd | undefined {
  const failure = parseTurnProviderFailure(rawItems);
  if (failure !== undefined) return { text: failure, isError: true };
  const text = lastReasonOf(latestTurnOf(rawItems).items, "assistant_message", (rec) => firstStringField(rec, "text"));
  return text === undefined ? undefined : { text, isError: false };
}

/**
 * Whether a turn started in this tail and only holds items that report how it ended, so it failed
 * before doing any work.
 */
export function isTurnWithoutWork(rawItems: unknown): boolean {
  const turn = latestTurnOf(rawItems);
  return turn.startsWithUserMessage && turn.items.every(isTurnOutcomeItem);
}

/**
 * Extracts why a T3 thread stopped or failed from `t3_thread_read` `items[]` (#BIT-132).
 * Scans the latest turn (after the last `user_message`) for `error` or `system_notice` items
 * (such as model usage limits, credit exhaustion, or terminal runtime errors) and falls back
 * to a short final assistant message when present.
 */
export function parseThreadStopReason(rawItems: unknown): string | undefined {
  const latestTurn = latestTurnOf(rawItems).items;
  const errorReason = lastReasonOf(latestTurn, "error", formatStopItemReason);
  const noticeReason = lastReasonOf(latestTurn, "system_notice", formatStopItemReason);
  if (errorReason && noticeReason && !errorReason.includes(noticeReason) && !noticeReason.includes(errorReason)) {
    return truncateStopReason(`${errorReason} — ${noticeReason}`);
  }
  return errorReason ?? noticeReason ?? lastReasonOf(latestTurn, "assistant_message", shortAssistantText);
}

/** The end of a thread's activity timeline; empty when it cannot be read. */
export async function fetchActivityTail(
  callTool: T3CallTool,
  threadId: string,
  threadSummary: T3ThreadSummary | undefined,
): Promise<unknown[]> {
  const itemCount = threadSummary?.itemCount ?? 0;
  let cursor = itemCount > STOP_REASON_TAIL_WINDOW ? itemCount - STOP_REASON_TAIL_WINDOW - 1 : undefined;
  const collected: unknown[] = [];

  for (let page = 0; page < STOP_REASON_MAX_PAGES; page++) {
    const payload = await callTool("t3_thread_read", {
      threadId,
      view: "activity",
      limit: STOP_REASON_TAIL_WINDOW,
      runLimit: 1,
      ...(cursor !== undefined ? { afterPosition: cursor } : {}),
    }).catch((): Record<string, unknown> => ({}));
    collected.push(...(Array.isArray(payload.items) ? (payload.items as unknown[]) : []));

    const nextPosition = positionOrUndefined(payload.nextPosition);
    if (payload.hasMore !== true || nextPosition === undefined || nextPosition === cursor) {
      break;
    }
    cursor = nextPosition;
  }

  return collected;
}

export async function fetchStopReasonFromActivity(
  callTool: T3CallTool,
  threadId: string,
  threadSummary: T3ThreadSummary | undefined,
  fallbackItems: unknown,
): Promise<string | undefined> {
  const tail = await fetchActivityTail(callTool, threadId, threadSummary);
  return parseThreadStopReason(tail) ?? parseThreadStopReason(fallbackItems);
}

/** Why a failed or stopped thread ended (#BIT-132), read from the end of its activity timeline. */
export async function readThreadStopReason(callTool: T3CallTool, threadId: string): Promise<string | undefined> {
  const payload = await callTool("t3_thread_read", {
    threadId,
    view: "activity",
    limit: STOP_REASON_TAIL_WINDOW,
    runLimit: 1,
  });
  const thread = parseThreadSummary(payload.thread, payload.pendingBackgroundTasks);
  return (thread?.itemCount ?? 0) > STOP_REASON_TAIL_WINDOW
    ? fetchStopReasonFromActivity(callTool, threadId, thread, payload.items)
    : parseThreadStopReason(payload.items);
}
