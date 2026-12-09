import {
  deriveLiveAgentRunState,
  type T3RunSummary,
  type T3ThreadMessage,
  type T3ThreadMessageRole,
  T3ThreadMessageSchema,
  type T3ThreadSummary,
} from "@bitig/core";
import { parseRecentRuns, parseThreadSummary } from "./thread-summary";
import { fetchStopReasonFromActivity } from "./stop-reason";
import type { T3CallTool } from "./session";
import { firstTextField, isRecord, omitUndefined, parseItems, positionOrUndefined } from "../records";

const MESSAGE_ROLES: ReadonlyMap<unknown, T3ThreadMessageRole> = new Map([
  ["user_message", "user"],
  ["assistant_message", "assistant"],
  ["proposed_plan", "plan"],
  ["plan", "plan"],
]);

function parseThreadMessage(item: unknown, maxCharsPerItem: number): T3ThreadMessage | undefined {
  if (!isRecord(item) || typeof item.text !== "string") return undefined;
  const role = MESSAGE_ROLES.get(item.type);
  if (!role) return undefined;
  const overMax = maxCharsPerItem > 0 && item.text.length > maxCharsPerItem;
  return T3ThreadMessageSchema.safeParse({
    position: positionOrUndefined(item.position),
    role,
    text: overMax ? item.text.slice(0, maxCharsPerItem) : item.text,
    truncated: item.textTruncated === true || overMax,
    ...omitUndefined({
      status: firstTextField(item, "status"),
      updatedAt: firstTextField(item, "updatedAt"),
    }),
  }).data;
}

/**
 * Extracts user, assistant, and plan messages from `t3_thread_read` `items[]`, ignoring tool calls,
 * reasoning, or malformed entries (#BIT-131). Plan documents arrive as `proposed_plan` items (#BIT-426).
 */
function parseThreadMessages(rawItems: unknown, maxCharsPerItem: number): T3ThreadMessage[] {
  return parseItems(rawItems, (item) => parseThreadMessage(item, maxCharsPerItem));
}

export interface T3ThreadMessagesReadout {
  thread?: T3ThreadSummary | undefined;
  recentRuns: T3RunSummary[];
  messages: T3ThreadMessage[];
  nextPosition: number | null;
  hasMore: boolean;
  stopReason?: string | undefined;
}

export interface ReadT3ThreadMessagesOptions {
  readonly afterPosition?: number | undefined;
  readonly limit: number;
  readonly maxCharsPerItem: number;
}

const MESSAGES_RUN_LIMIT = 5;

export async function readThreadMessages(
  callTool: T3CallTool,
  threadId: string,
  options: ReadT3ThreadMessagesOptions,
): Promise<T3ThreadMessagesReadout> {
  const { afterPosition, limit, maxCharsPerItem } = options;
  const payload = await callTool("t3_thread_read", {
    threadId,
    view: "messages",
    limit,
    maxCharsPerItem,
    runLimit: MESSAGES_RUN_LIMIT,
    ...(afterPosition !== undefined ? { afterPosition } : {}),
  });
  const thread = parseThreadSummary(payload.thread, payload.pendingBackgroundTasks);
  const recentRuns = parseRecentRuns(payload.recentRuns);
  const messages = parseThreadMessages(payload.items, maxCharsPerItem);
  const hasMore = payload.hasMore === true;
  const liveState = deriveLiveAgentRunState({ thread, recentRuns });
  const stopReason =
    !hasMore && (liveState === "failed" || liveState === "stopped")
      ? await fetchStopReasonFromActivity(callTool, threadId, thread, payload.items)
      : undefined;
  return {
    ...(thread ? { thread } : {}),
    recentRuns,
    messages,
    nextPosition: positionOrUndefined(payload.nextPosition) ?? messages.at(-1)?.position ?? null,
    hasMore,
    ...(stopReason ? { stopReason } : {}),
  };
}
