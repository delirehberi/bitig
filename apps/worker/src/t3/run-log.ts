import {
  NotFoundError,
  RUN_LOG_LABEL_MAX,
  RUN_LOG_TEXT_MAX,
  RunLogEntrySchema,
  resolveTaskRef,
  type AgentRun,
  type RunLogEntry,
  type RunLogKind,
  type RunLogPage,
} from "@bitig/core";
import { z } from "zod";
import type { T3McpClient } from "./client";
import { createActiveT3McpClient, requireRecordedHostId, type T3ServiceDeps } from "./service";

/** Entries fetched per T3 request; the drawer asks for the next page until T3 reports the end. */
export const RUN_LOG_PAGE_SIZE = 50;
const RUN_LOG_TIMEOUT_MS = 15_000;

const RunLogItemSchema = z.looseObject({
  position: z.number().int().nonnegative(),
  type: z.string(),
  text: z.string().optional(),
  title: z.string().optional(),
  createdAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime(),
});

interface ItemClassification {
  readonly kind: RunLogKind;
  readonly label: string;
}

const ITEM_CLASSIFICATIONS: Readonly<Record<string, ItemClassification>> = {
  user_message: { kind: "user", label: "You" },
  assistant_message: { kind: "assistant", label: "Agent" },
  command_execution: { kind: "command", label: "Ran command" },
  tool_call: { kind: "command", label: "Ran tool" },
  file_change: { kind: "edit", label: "Changed file" },
  file_edit: { kind: "edit", label: "Changed file" },
  read_file: { kind: "read", label: "Read file" },
  file_read: { kind: "read", label: "Read file" },
  reasoning: { kind: "thinking", label: "Thinking" },
  plan: { kind: "thinking", label: "Plan" },
  proposed_plan: { kind: "thinking", label: "Plan" },
  approval_request: { kind: "waiting", label: "Waiting for approval" },
  user_input_request: { kind: "waiting", label: "Waiting for input" },
};

/** Maps T3 thread items to run log entries, skipping malformed items. Exported for tests. */
export function parseRunLogItems(rawItems: unknown): RunLogEntry[] {
  if (!Array.isArray(rawItems)) return [];
  const entries: RunLogEntry[] = [];
  for (const raw of rawItems) {
    const item = RunLogItemSchema.safeParse(raw);
    if (!item.success) continue;
    const classification = ITEM_CLASSIFICATIONS[item.data.type] ?? {
      kind: "other",
      label: item.data.type.slice(0, RUN_LOG_LABEL_MAX),
    };
    const text = (item.data.text ?? item.data.title)?.slice(0, RUN_LOG_TEXT_MAX);
    const entry = RunLogEntrySchema.safeParse({
      position: item.data.position,
      kind: classification.kind,
      label: classification.label,
      ...(text ? { text } : {}),
      at: item.data.createdAt ?? item.data.updatedAt,
    });
    if (entry.success) entries.push(entry.data);
  }
  return entries;
}

/** One page of a run or conversation thread transcript, read forward from `afterPosition` (exclusive). */
export async function readRunLogPage(
  client: Pick<T3McpClient, "withSession">,
  target: Pick<AgentRun, "id" | "threadId">,
  options: { readonly afterPosition?: number | undefined; readonly signal: AbortSignal },
): Promise<RunLogPage> {
  return client.withSession(
    async (callTool) => {
      const payload = await callTool("t3_thread_read", {
        threadId: target.threadId,
        view: "activity",
        limit: RUN_LOG_PAGE_SIZE,
        maxCharsPerItem: RUN_LOG_TEXT_MAX,
        ...(options.afterPosition !== undefined ? { afterPosition: options.afterPosition } : {}),
      });
      const entries = parseRunLogItems(payload.items);
      const nextPosition =
        typeof payload.nextPosition === "number" && Number.isInteger(payload.nextPosition) && payload.nextPosition >= 0
          ? payload.nextPosition
          : (entries.at(-1)?.position ?? null);
      return { runId: target.id, entries, nextPosition, hasMore: payload.hasMore === true };
    },
    { signal: options.signal, timeoutMs: RUN_LOG_TIMEOUT_MS },
  );
}

/**
 * A page of the task's current (or most recent) run transcript. A task with no run, or whose run
 * has not reached T3 yet, has an empty transcript.
 */
export async function readTaskRunLogPage(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "encryptionKey" | "fetchFn" | "now">,
  taskRef: string,
  options: { readonly afterPosition?: number | undefined; readonly signal: AbortSignal },
): Promise<RunLogPage> {
  const taskId = await resolveTaskRef(deps.storage, taskRef, { signal: options.signal });
  if (!(await deps.storage.getTask(taskId, { signal: options.signal }))) throw new NotFoundError("task", taskRef);
  const run = await deps.store.getAgentRunByTaskId(taskId);
  if (!run || run.threadId.startsWith("queued:")) {
    return { runId: null, entries: [], nextPosition: null, hasMore: false };
  }
  const client = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: run.hostId,
    fetchFn: deps.fetchFn,
    now: deps.now?.() ?? Date.now(),
  });
  return readRunLogPage(client, run, options);
}

/**
 * A page of a conversation thread's run transcript, read from its originating T3 host on demand
 * (#BIT-349). Works for project conversations and global conversations without a project (`projectId: null`).
 */
export async function readProjectT3ThreadRunLogPage(
  deps: Pick<T3ServiceDeps, "store" | "storage" | "encryptionKey" | "fetchFn" | "now">,
  projectId: string | null,
  threadId: string,
  options: {
    readonly hostId?: string | undefined;
    readonly afterPosition?: number | undefined;
    readonly signal: AbortSignal;
  },
): Promise<RunLogPage> {
  if (projectId !== null && !(await deps.storage.getProject(projectId, { signal: options.signal }))) {
    throw new NotFoundError("project", projectId);
  }
  const thread = await deps.store.getProjectThread(projectId, threadId, options.hostId);
  if (!thread) {
    throw new NotFoundError("t3_thread", threadId);
  }
  if (thread.threadId.startsWith("queued:")) {
    return { runId: null, entries: [], nextPosition: null, hasMore: false };
  }
  const targetHostId = requireRecordedHostId(thread.hostId);
  const client = await createActiveT3McpClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: targetHostId,
    fetchFn: deps.fetchFn,
    now: deps.now?.() ?? Date.now(),
  });
  return readRunLogPage(client, thread, {
    afterPosition: options.afterPosition,
    signal: options.signal,
  });
}
