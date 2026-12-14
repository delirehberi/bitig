import {
  type AgentRunState,
  type ChecklistItem,
  deriveLiveAgentRunState,
  isPullRequestWatchBackgroundTaskId,
  type RunActivity,
  type TurnEnd,
} from "@bitig/core";
import { z } from "zod";
import { parsePendingBackgroundTasks, type T3McpClient } from "./client";
import { parseTurnEnd } from "./client/stop-reason";
import { streamItems, type StuckEvent, stuckEvents } from "./stuck-events";
import { DEFAULT_STUCK_THRESHOLDS, type StuckThresholds } from "./stuck-detector";
import { parseItems } from "./records";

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
  command_execution: "command",
  tool_call: "command",
  file_change: "edit",
  file_edit: "edit",
  read_file: "read",
  file_read: "read",
  reasoning: "thinking",
  plan: "thinking",
  approval_request: "waiting",
  user_input_request: "waiting",
};
const ACTION_LABELS: Readonly<Record<RunActivity["kind"], string>> = {
  command: "running command",
  edit: "editing files",
  read: "reading files",
  thinking: "thinking",
  waiting: "waiting",
};

export interface ActivityReadout {
  readonly state: AgentRunState;
  readonly key: string;
  readonly activity: RunActivity;
  /** The thread's last error or message (#BIT-459), kept when the silent-run sweep flags the run. */
  readonly turnEnd?: TurnEnd | undefined;
  readonly detection?: {
    readonly events: readonly StuckEvent[];
    readonly checklist: readonly ChecklistItem[];
    readonly thresholds: StuckThresholds;
  };
}

type ActivityItem = z.output<typeof ItemSchema>;
type BackgroundTask = NonNullable<ReturnType<typeof parsePendingBackgroundTasks>>[number];

function findLatestItem(items: unknown): ActivityItem | undefined {
  return parseItems(items, (item) => ItemSchema.safeParse(item).data).sort(
    (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
  )[0];
}

function findBackgroundCommand(tasks: readonly BackgroundTask[] = []): BackgroundTask | undefined {
  return tasks.find((task) => task.kind === "command" || task.kind === undefined);
}

function latestTimestamp(...timestamps: readonly (string | undefined)[]): string | undefined {
  return timestamps
    .filter((value) => value !== undefined)
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0];
}

/** What the agent is doing. `key` changes when it moves on to something else. */
function describeAction(
  state: AgentRunState,
  background: BackgroundTask | undefined,
  latest: ActivityItem | undefined,
): Pick<RunActivity, "kind" | "label"> & { readonly key: string } {
  if (state === "waiting_for_approval") return { key: state, kind: "waiting", label: "waiting for approval" };
  const key = background?.taskId ?? latest?.itemId ?? state;
  if (background) return { key, kind: "command", label: "running background command" };
  const kind = ACTION_KINDS[latest?.type ?? ""] ?? "thinking";
  return { key, kind, label: ACTION_LABELS[kind] };
}

/** Awaited background work is live activity, so a quiet test run is not silent. PR watches never count (BIT-393). */
function hasAwaitedBackground(tasks: readonly BackgroundTask[] | undefined): boolean {
  return (tasks ?? []).some((task) => task.awaited !== false && !isPullRequestWatchBackgroundTaskId(task.taskId));
}

export function parseActivityReadout(payload: Record<string, unknown>, now: number): ActivityReadout {
  const thread = ThreadSchema.parse(payload.thread);
  const pendingBackgroundTasks = parsePendingBackgroundTasks(
    thread.pendingBackgroundTasks ?? payload.pendingBackgroundTasks,
  );
  const recentRuns = z
    .array(z.object({ status: z.string().optional(), state: z.string().optional() }))
    .catch([])
    .parse(payload.recentRuns);
  const state = deriveLiveAgentRunState({ thread: { ...thread, pendingBackgroundTasks }, recentRuns });
  const latest = findLatestItem(payload.items);
  const background = findBackgroundCommand(pendingBackgroundTasks);
  const { key, kind, label } = describeAction(state, background, latest);
  const nowIso = new Date(now).toISOString();
  const timestamp = latestTimestamp(thread.updatedAt, latest?.updatedAt) ?? nowIso;
  const { createdAt, updatedAt = timestamp }: Partial<ActivityItem> = latest ?? {};
  return {
    state,
    key,
    activity: {
      kind,
      label,
      startedAt: background ? nowIso : (createdAt ?? updatedAt),
      lastEventAt: hasAwaitedBackground(pendingBackgroundTasks) ? nowIso : timestamp,
    },
  };
}

export async function readThreadActivity(
  client: T3McpClient,
  threadId: string,
  signal: AbortSignal,
): Promise<ActivityReadout> {
  return client.withSession(
    async (callTool) => {
      const args = { threadId, view: "activity", runLimit: 1, maxCharsPerItem: ACTIVITY_TEXT_LIMIT };
      const head = await callTool("t3_thread_read", { ...args, limit: 1 });
      const thread = ThreadSchema.parse(head.thread);
      const tail =
        (thread.itemCount ?? 0) > 1
          ? await callTool("t3_thread_read", {
              ...args,
              limit: ACTIVITY_TAIL_SIZE,
              afterPosition: Math.max(0, (thread.itemCount ?? 0) - ACTIVITY_TAIL_SIZE - 1),
            })
          : head;
      const readout = parseActivityReadout(tail, Date.now());
      const events = await stuckEvents(streamItems(tail.items), thread.activeRunId ?? undefined);
      return {
        ...readout,
        turnEnd: parseTurnEnd(tail.items),
        detection: { events, checklist: [], thresholds: DEFAULT_STUCK_THRESHOLDS },
      };
    },
    { signal, timeoutMs: ACTIVITY_TIMEOUT_MS },
  );
}
