import { T3_THREAD_LIST_MAX_LIMIT } from "./constants";
import type { MockT3ServerState } from "./mock-state";

type ToolPayloadResult = { payload: Record<string, unknown> } | { error: string };
type ToolPayloadHandler = (
  state: MockT3ServerState,
  origin: string,
  toolArgs: Record<string, unknown>,
) => ToolPayloadResult;

const DEFAULT_PROJECT = {
  id: "t3-proj-bitig",
  title: "bitig",
  displayName: "Bitig Workspace",
  workspaceRoot: "/home/delirehberi/www/bitig",
};

const ORCHESTRATOR_CAPABILITIES_PAYLOAD: Record<string, unknown> = {
  providers: [
    {
      providerInstanceId: "prov-claude",
      driverKind: "claude",
      displayName: "Claude Code",
      canRunChildTask: true,
      models: [
        {
          id: "claude-opus-4-7",
          label: "Claude Opus 4.7",
          options: [
            { id: "effort", values: ["low", "medium", "high"], default: "medium" },
            { id: "fastMode", values: [false, true] },
          ],
        },
      ],
    },
    {
      providerInstanceId: "prov-codex",
      driverKind: "codex",
      displayName: "Codex",
      canRunChildTask: true,
      models: [
        {
          id: "gpt-6-sol",
          options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
        },
      ],
    },
    {
      providerInstanceId: "prov-disabled",
      driverKind: "cursor",
      displayName: "Cursor",
      canRunChildTask: false,
      models: [{ id: "cursor-model", label: "Cursor Model" }],
    },
  ],
};

function handleProjectList(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const remoteProjects = state.remoteProjects;
  if (!remoteProjects) return { payload: { projects: [DEFAULT_PROJECT] } };
  const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : 50;
  const cursor = typeof toolArgs.cursor === "number" ? toolArgs.cursor : 0;
  const next = cursor + limit;
  return {
    payload: {
      projects: remoteProjects.slice(cursor, next),
      nextCursor: next < remoteProjects.length ? next : null,
    },
  };
}

function handleProjectCreate(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const remoteProjects = state.remoteProjects;
  if (!remoteProjects) return { payload: {} };
  const created = {
    id: `t3-proj-${String(remoteProjects.length + 1)}`,
    title: String(toolArgs.title),
    workspaceRoot: String(toolArgs.workspaceRoot),
  };
  remoteProjects.push(created);
  return { payload: { project: created } };
}

function handleProjectDelete(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const remoteProjects = state.remoteProjects;
  if (!remoteProjects) return { payload: {} };
  const index = remoteProjects.findIndex((project) => project.id === toolArgs.projectId);
  if (index >= 0) remoteProjects.splice(index, 1);
  return { payload: { ok: true } };
}

function handleThreadLaunch(state: MockT3ServerState, origin: string): ToolPayloadResult {
  const launchedId = state.launchThreadIds?.shift() ?? state.launchThreadId ?? "thread-abc-123";
  const link = state.launchEnvironmentId
    ? `${origin}/${state.launchEnvironmentId}/${encodeURIComponent(launchedId)}`
    : `${origin}/threads/${launchedId}`;
  return { payload: { threadId: launchedId, link } };
}

function handleThreadList(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const statuses = Array.isArray(toolArgs.statuses) ? (toolArgs.statuses as unknown[]) : undefined;
  const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : undefined;
  if (limit !== undefined && (limit < 1 || limit > T3_THREAD_LIST_MAX_LIMIT)) {
    return { error: `limit must be 1..${String(T3_THREAD_LIST_MAX_LIMIT)}` };
  }
  const matching = state.threadList.filter((thread) => !statuses || statuses.includes(thread.status));
  return { payload: { threads: limit === undefined ? matching : matching.slice(0, limit) } };
}

function filterThreadItems(rawItems: unknown[], toolArgs: Record<string, unknown>): unknown[] {
  const viewFiltered =
    toolArgs.view === "messages"
      ? rawItems.filter((item) => {
          if (!item || typeof item !== "object") return true;
          const itemType = (item as Record<string, unknown>).type;
          return itemType !== "error" && itemType !== "system_notice";
        })
      : rawItems;
  const afterPos = typeof toolArgs.afterPosition === "number" ? toolArgs.afterPosition : undefined;
  if (afterPos === undefined) return viewFiltered;
  return viewFiltered.filter((item) => {
    if (!item || typeof item !== "object") return true;
    const pos = (item as Record<string, unknown>).position;
    return typeof pos === "number" ? pos > afterPos : true;
  });
}

function findLastItemPosition(items: unknown[]): number | null {
  let lastPos: number | null = null;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const pos = (item as Record<string, unknown>).position;
    if (typeof pos === "number") lastPos = pos;
  }
  return lastPos;
}

function buildThreadReadHeader(state: MockT3ServerState, threadId: unknown, rawCount: number): Record<string, unknown> {
  const listed = state.threadList.find((thread) => thread.threadId === threadId);
  const pendingBackgroundTasks =
    listed && "pendingBackgroundTasks" in listed ? listed.pendingBackgroundTasks : state.pendingBackgroundTasks;
  return {
    ...state.gitMetadata,
    id: "thread-abc-123",
    status: typeof listed?.status === "string" ? listed.status : state.threadStatus,
    pendingRequestCount:
      typeof listed?.pendingRequestCount === "number" ? listed.pendingRequestCount : state.pendingRequestCount,
    activeRunId: listed && "activeRunId" in listed ? listed.activeRunId : state.activeRunId,
    ...(pendingBackgroundTasks !== undefined ? { pendingBackgroundTasks } : {}),
    itemCount: rawCount,
  };
}

function handleThreadRead(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const rawItems = state.threadItems ?? [];
  const filteredItems = filterThreadItems(rawItems, toolArgs);
  return {
    payload: {
      thread: buildThreadReadHeader(state, toolArgs.threadId, rawItems.length),
      recentRuns: [
        { status: state.recentRunStatus, ...(state.recentRunTiming ?? {}) },
        ...Array.from({ length: state.earlierRunCount ?? 0 }, () => ({ status: "completed" })),
      ],
      items: filteredItems,
      nextPosition: findLastItemPosition(filteredItems),
      hasMore: state.threadHasMore ?? false,
    },
  };
}

function handlePendingRequest(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  if (toolArgs.action === state.failPendingRequestAction) return { error: "T3 is busy" };
  if (toolArgs.action === "list") {
    const listed =
      typeof toolArgs.threadId === "string"
        ? state.threadList.find((t) => (t.threadId ?? t.id) === toolArgs.threadId)
        : undefined;
    const isEmpty = listed && typeof listed.pendingRequestCount === "number" && listed.pendingRequestCount === 0;
    return { payload: { requestIds: isEmpty ? [] : state.pendingRequestIds } };
  }
  if (toolArgs.action === "read") {
    return { payload: { requestId: toolArgs.requestId, questions: state.pendingQuestions } };
  }
  if (toolArgs.action === "respond") return { payload: { ok: true } };
  return { payload: {} };
}

function handleThreadConfigure(
  state: MockT3ServerState,
  _origin: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  if (toolArgs.modelSelection && typeof toolArgs.modelSelection === "object") {
    state.threadModelSelection = toolArgs.modelSelection as Record<string, unknown>;
  }
  return {
    payload: {
      threadId: toolArgs.threadId,
      modelSelection: state.threadModelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
    },
  };
}

const OK_HANDLER: ToolPayloadHandler = () => ({ payload: { ok: true } });

const TOOL_HANDLERS: Record<string, ToolPayloadHandler> = {
  t3_project_list: handleProjectList,
  t3_project_create: handleProjectCreate,
  t3_project_delete: handleProjectDelete,
  orchestrator_capabilities: () => ({ payload: ORCHESTRATOR_CAPABILITIES_PAYLOAD }),
  t3_thread_launch: handleThreadLaunch,
  t3_thread_list: handleThreadList,
  t3_thread_read: handleThreadRead,
  t3_worktree_list: (state) => ({ payload: { refs: state.worktreeRefs ?? [] } }),
  t3_pending_request: handlePendingRequest,
  t3_thread_send: OK_HANDLER,
  t3_thread_interrupt: OK_HANDLER,
  t3_thread_organize: OK_HANDLER,
  t3_thread_configure: handleThreadConfigure,
};

/** Builds the structured payload the fake T3 host returns for one MCP tool call. */
export function buildToolPayload(
  state: MockT3ServerState,
  origin: string,
  toolName: string,
  toolArgs: Record<string, unknown>,
): ToolPayloadResult {
  const handler = TOOL_HANDLERS[toolName];
  return handler ? handler(state, origin, toolArgs) : { payload: {} };
}
