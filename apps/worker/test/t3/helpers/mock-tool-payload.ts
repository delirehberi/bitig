import { T3_THREAD_LIST_MAX_LIMIT } from "./constants";
import type { MockT3ServerState } from "./mock-state";

/** Builds the structured payload the fake T3 host returns for one MCP tool call. */
export function buildToolPayload(
  state: MockT3ServerState,
  origin: string,
  toolName: string,
  toolArgs: Record<string, unknown>,
): { payload: Record<string, unknown> } | { error: string } {
  let payload: Record<string, unknown> = {};
  const remoteProjects = state.remoteProjects;
  if (toolName === "t3_project_list" && remoteProjects) {
    const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : 50;
    const cursor = typeof toolArgs.cursor === "number" ? toolArgs.cursor : 0;
    const next = cursor + limit;
    payload = {
      projects: remoteProjects.slice(cursor, next),
      nextCursor: next < remoteProjects.length ? next : null,
    };
  } else if (toolName === "t3_project_create" && remoteProjects) {
    const created = {
      id: `t3-proj-${String(remoteProjects.length + 1)}`,
      title: String(toolArgs.title),
      workspaceRoot: String(toolArgs.workspaceRoot),
    };
    remoteProjects.push(created);
    payload = { project: created };
  } else if (toolName === "t3_project_delete" && remoteProjects) {
    const index = remoteProjects.findIndex((project) => project.id === toolArgs.projectId);
    if (index >= 0) remoteProjects.splice(index, 1);
    payload = { ok: true };
  } else if (toolName === "t3_project_list") {
    payload = {
      projects: [
        {
          id: "t3-proj-bitig",
          title: "bitig",
          displayName: "Bitig Workspace",
          workspaceRoot: "/home/delirehberi/www/bitig",
        },
      ],
    };
  } else if (toolName === "orchestrator_capabilities") {
    payload = {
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
  } else if (toolName === "t3_thread_launch") {
    const launchedId = state.launchThreadIds?.shift() ?? state.launchThreadId ?? "thread-abc-123";
    payload = {
      threadId: launchedId,
      link: state.launchEnvironmentId
        ? `${origin}/${state.launchEnvironmentId}/${encodeURIComponent(launchedId)}`
        : `${origin}/threads/${launchedId}`,
    };
  } else if (toolName === "t3_thread_list") {
    // Like T3: `statuses` filters the threads, then `limit` caps the page (#BIT-218).
    const statuses = Array.isArray(toolArgs.statuses) ? (toolArgs.statuses as unknown[]) : undefined;
    const limit = typeof toolArgs.limit === "number" ? toolArgs.limit : undefined;
    // T3's schema caps `limit` at 100 and rejects larger values (#BIT-215).
    if (limit !== undefined && (limit < 1 || limit > T3_THREAD_LIST_MAX_LIMIT)) {
      return { error: `limit must be 1..${String(T3_THREAD_LIST_MAX_LIMIT)}` };
    }
    const matching = state.threadList.filter((thread) => !statuses || statuses.includes(thread.status));
    payload = {
      threads: limit === undefined ? matching : matching.slice(0, limit),
    };
  } else if (toolName === "t3_thread_read") {
    const rawItems = state.threadItems ?? [];
    const viewFiltered =
      toolArgs.view === "messages"
        ? rawItems.filter((item) => {
            if (!item || typeof item !== "object") return true;
            const itemType = (item as Record<string, unknown>).type;
            return itemType !== "error" && itemType !== "system_notice";
          })
        : rawItems;
    const afterPos =
      typeof toolArgs.afterPosition === "number" ? toolArgs.afterPosition : undefined;
    const filteredItems =
      afterPos === undefined
        ? viewFiltered
        : viewFiltered.filter((item) => {
            if (!item || typeof item !== "object") return true;
            const pos = (item as Record<string, unknown>).position;
            return typeof pos === "number" ? pos > afterPos : true;
          });
    let lastPos: number | null = null;
    for (const item of filteredItems) {
      if (item && typeof item === "object") {
        const pos = (item as Record<string, unknown>).position;
        if (typeof pos === "number") {
          lastPos = pos;
        }
      }
    }
    // A thread the test lists reads with its listed live state; other threads use the shared state (#BIT-218).
    const listedThread = state.threadList.find((thread) => thread.threadId === toolArgs.threadId);
    const pendingBackgroundTasks =
      listedThread && "pendingBackgroundTasks" in listedThread
        ? listedThread.pendingBackgroundTasks
        : state.pendingBackgroundTasks;
    payload = {
      thread: {
        ...state.gitMetadata,
        id: "thread-abc-123",
        status: typeof listedThread?.status === "string" ? listedThread.status : state.threadStatus,
        pendingRequestCount:
          typeof listedThread?.pendingRequestCount === "number"
            ? listedThread.pendingRequestCount
            : state.pendingRequestCount,
        activeRunId: listedThread && "activeRunId" in listedThread ? listedThread.activeRunId : state.activeRunId,
        ...(pendingBackgroundTasks !== undefined ? { pendingBackgroundTasks } : {}),
        itemCount: rawItems.length,
      },
      recentRuns: [
        { status: state.recentRunStatus, ...(state.recentRunTiming ?? {}) },
        ...Array.from({ length: state.earlierRunCount ?? 0 }, () => ({ status: "completed" })),
      ],
      items: filteredItems,
      nextPosition: lastPos,
      hasMore: state.threadHasMore ?? false,
    };
  } else if (toolName === "t3_worktree_list") {
    payload = {
      refs: state.worktreeRefs ?? [],
    };
  } else if (toolName === "t3_pending_request") {
    if (toolArgs.action === "list") {
      const listed =
        typeof toolArgs.threadId === "string"
          ? state.threadList.find((t) => (t.threadId ?? t.id) === toolArgs.threadId)
          : undefined;
      const requestIds =
        listed && typeof listed.pendingRequestCount === "number" && listed.pendingRequestCount === 0
          ? []
          : state.pendingRequestIds;
      payload = { requestIds };
    } else if (toolArgs.action === "read") {
      payload = {
        requestId: toolArgs.requestId,
        questions: state.pendingQuestions,
      };
    } else if (toolArgs.action === "respond") {
      payload = { ok: true };
    }
  } else if (toolName === "t3_thread_send") {
    payload = { ok: true };
  } else if (toolName === "t3_thread_interrupt") {
    payload = { ok: true };
  } else if (toolName === "t3_thread_organize") {
    payload = { ok: true };
  } else if (toolName === "t3_thread_configure") {
    if (toolArgs.modelSelection && typeof toolArgs.modelSelection === "object") {
      state.threadModelSelection = toolArgs.modelSelection as Record<string, unknown>;
    }
    payload = {
      threadId: toolArgs.threadId,
      modelSelection: state.threadModelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
    };
  }
  return { payload };
}
