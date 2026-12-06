import {
  type T3RunSummary,
  type T3ThreadMessage,
  T3ThreadMessageSchema,
  type T3ThreadSummary,
} from "@bitig/core";

/**
 * Extracts user and assistant messages from `t3_thread_read` `items[]`, ignoring tool calls,
 * reasoning, or malformed entries (#BIT-131).
 */
export function parseThreadMessages(rawItems: unknown, maxCharsPerItem: number): T3ThreadMessage[] {
  if (!Array.isArray(rawItems)) return [];
  const messages: T3ThreadMessage[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const role =
      rec.type === "user_message"
        ? "user"
        : rec.type === "assistant_message"
          ? "assistant"
          : undefined;
    if (!role) continue;
    if (typeof rec.position !== "number" || !Number.isInteger(rec.position) || rec.position < 0) {
      continue;
    }
    if (typeof rec.text !== "string") continue;

    const overMax = maxCharsPerItem > 0 && rec.text.length > maxCharsPerItem;
    const text = overMax ? rec.text.slice(0, maxCharsPerItem) : rec.text;
    const truncated = rec.textTruncated === true || overMax;

    const parsed = T3ThreadMessageSchema.safeParse({
      position: rec.position,
      role,
      text,
      truncated,
      ...(typeof rec.status === "string" && rec.status.trim().length > 0
        ? { status: rec.status.trim() }
        : {}),
      ...(typeof rec.updatedAt === "string" && rec.updatedAt.trim().length > 0
        ? { updatedAt: rec.updatedAt.trim() }
        : {}),
    });
    if (parsed.success) {
      messages.push(parsed.data);
    }
  }
  return messages;
}

export interface T3ThreadMessagesReadout {
  thread?: T3ThreadSummary | undefined;
  recentRuns: T3RunSummary[];
  messages: T3ThreadMessage[];
  nextPosition: number | null;
  hasMore: boolean;
  stopReason?: string | undefined;
}
