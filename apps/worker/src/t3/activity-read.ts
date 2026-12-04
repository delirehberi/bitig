import { deriveLiveAgentRunState, type AgentRunState, type ChecklistItem, type RunActivity } from "@bitig/core";
import { z } from "zod";
import { parsePendingBackgroundTasks, type T3McpClient } from "./client";
import { streamItems, stuckEvents, type StuckEvent } from "./stuck-events";
import { DEFAULT_STUCK_THRESHOLDS, type StuckThresholds } from "./stuck-detector";

const ACTIVITY_TAIL_SIZE = 30;
const ACTIVITY_TEXT_LIMIT = 16_000;
const ACTIVITY_TIMEOUT_MS = 10_000;
const ThreadSchema = z.looseObject({
  status: z.string().optional(),
  activeRunId: z.string().nullable().optional(),
  pendingRequestCount: z.number().optional(),
  itemCount: z.number().int().nonnegative().optional(),
  updatedAt: z.iso.datetime().optional(),
});
const ItemSchema = z.object({
  itemId: z.string(),
  type: z.string(),
  updatedAt: z.iso.datetime(),
  createdAt: z.iso.datetime().optional(),
});
const ACTION_KINDS: Readonly<Record<string, RunActivity["kind"]>> = {
  command_execution: "command", tool_call: "command", file_change: "edit", file_edit: "edit",
  read_file: "read", file_read: "read", reasoning: "thinking", plan: "thinking",
  approval_request: "waiting", user_input_request: "waiting",
};
const ACTION_LABELS: Readonly<Record<RunActivity["kind"], string>> = {
  command: "running command", edit: "editing files", read: "reading files",
  thinking: "thinking", waiting: "waiting",
};

export interface ActivityReadout {
  readonly state: AgentRunState;
  readonly key: string;
  readonly activity: RunActivity;
  readonly detection?: {
    readonly events: readonly StuckEvent[];
    readonly checklist: readonly ChecklistItem[];
    readonly thresholds: StuckThresholds;
  };
}

export function parseActivityReadout(payload: Record<string, unknown>, now: number): ActivityReadout {
  const thread = ThreadSchema.parse(payload.thread);
  const pendingBackgroundTasks = parsePendingBackgroundTasks(thread.pendingBackgroundTasks ?? payload.pendingBackgroundTasks);
  const recentRuns = z.array(z.object({ status: z.string().optional(), state: z.string().optional() }))
    .catch([]).parse(payload.recentRuns);
  const state = deriveLiveAgentRunState({ thread: { ...thread, pendingBackgroundTasks }, recentRuns });
  const items: unknown[] = Array.isArray(payload.items) ? payload.items : [];
  const latest = items.map((item) => ItemSchema.safeParse(item)).filter((item) => item.success)
    .map((item) => item.data).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0];
  const background = pendingBackgroundTasks?.find((task) => task.kind === "command" || task.kind === undefined);
  const waiting = state === "waiting_for_approval";
  const kind = waiting ? "waiting" : background ? "command" : ACTION_KINDS[latest?.type ?? ""] ?? "thinking";
  const timestamp = [thread.updatedAt, latest?.updatedAt].filter((value) => value !== undefined)
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? new Date(now).toISOString();
  return {
    state,
    key: waiting ? state : background?.taskId ?? latest?.itemId ?? state,
    activity: {
      kind,
      label: waiting ? "waiting for approval" : background ? "running background command" : ACTION_LABELS[kind],
      startedAt: background ? new Date(now).toISOString() : latest?.createdAt ?? latest?.updatedAt ?? timestamp,
      lastEventAt: pendingBackgroundTasks?.length ? new Date(now).toISOString() : timestamp,
    },
  };
}

export async function readThreadActivity(
  client: T3McpClient,
  threadId: string,
  signal: AbortSignal,
): Promise<ActivityReadout> {
  return client.withSession(async (callTool) => {
    const args = { threadId, view: "activity", runLimit: 1, maxCharsPerItem: ACTIVITY_TEXT_LIMIT };
    const head = await callTool("t3_thread_read", { ...args, limit: 1 });
    const thread = ThreadSchema.parse(head.thread);
    const tail = (thread.itemCount ?? 0) > 1
      ? await callTool("t3_thread_read", {
          ...args, limit: ACTIVITY_TAIL_SIZE,
          afterPosition: Math.max(0, (thread.itemCount ?? 0) - ACTIVITY_TAIL_SIZE - 1),
        })
      : head;
    const readout = parseActivityReadout(tail, Date.now());
    const events = await stuckEvents(streamItems(tail.items), thread.activeRunId ?? undefined);
    return { ...readout, detection: { events, checklist: [], thresholds: DEFAULT_STUCK_THRESHOLDS } };
  }, { signal, timeoutMs: ACTIVITY_TIMEOUT_MS });
}
