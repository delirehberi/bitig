import type { RunLogEntry, RunLogPage } from "@bitig/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "./useRealtime";
import {
  CONVERSATION_RUN_LOG_POLL_INTERVAL_MS,
  useConversationRunLog,
  useRunLog,
  type ConversationRunLogTarget,
} from "./useRunLog";

const TASK_ID = "01a239ec-3a30-7746-9a37-a41713f5d941";
const PROJECT_ID = "01a239ec-3a30-7746-9a37-a41713f5d942";
const RUN_ID = "01a23d38-998c-7080-be6e-0a53a11eed8b";
const AT = "2026-12-03T12:00:00.000Z";
const LATER = "2026-12-03T12:01:00.000Z";

function entry(position: number): RunLogEntry {
  return { position, kind: "command", label: "Ran command", at: AT };
}

function page(overrides: Partial<RunLogPage>): RunLogPage {
  return { runId: RUN_ID, entries: [], nextPosition: null, hasMore: false, ...overrides };
}

function requestUrl(input: RequestInfo | URL): URL {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  return new URL(url, "http://localhost");
}

function afterParam(input: RequestInfo | URL): string | null {
  return requestUrl(input).searchParams.get("after");
}

function requestedPositions(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>): (string | null)[] {
  return fetchMock.mock.calls.map(([input]) => afterParam(input));
}

describe("useRunLog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads every page in order and keeps the entries oldest first", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body =
        after === null
          ? page({ entries: [entry(0)], nextPosition: 0, hasMore: true })
          : page({ entries: [entry(1)], nextPosition: 1, hasMore: false });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useRunLog(TASK_ID));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.entries.map((item) => item.position)).toEqual([0, 1]);
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);
  });

  it("stops the request in flight when unmounted, so closing the drawer stops loading", async () => {
    let aborted = false;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderHook(() => useRunLog(TASK_ID));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    unmount();

    expect(aborted).toBe(true);
  });

  it("fetches only what is new after a run activity event", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body =
        after === null
          ? page({ entries: [entry(0)], nextPosition: 0 })
          : page({ entries: [entry(3)], nextPosition: 3 });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useRunLog(TASK_ID));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.activity", runId: RUN_ID, taskId: TASK_ID, activity: null });
    });

    await waitFor(() => {
      expect(result.current.entries.map((item) => item.position)).toEqual([0, 3]);
    });
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);
  });
});

describe("useConversationRunLog (#BIT-349)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function conversationTarget(overrides: Partial<ConversationRunLogTarget> = {}): ConversationRunLogTarget {
    return {
      projectId: PROJECT_ID,
      threadId: "thread-1",
      hostId: "host-a",
      state: "finished",
      updatedAt: AT,
      ...overrides,
    };
  }

  it("reads pages in order for a project conversation with hostId and after cursor", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body =
        after === null
          ? page({ entries: [entry(0)], nextPosition: 0, hasMore: true })
          : page({ entries: [entry(2)], nextPosition: 2, hasMore: false });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useConversationRunLog(conversationTarget()));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.entries.map((item) => item.position)).toEqual([0, 2]);
    const firstUrl = requestUrl(fetchMock.mock.calls[0]?.[0] ?? "");
    const secondUrl = requestUrl(fetchMock.mock.calls[1]?.[0] ?? "");
    expect(firstUrl.pathname).toBe(`/api/t3/projects/${PROJECT_ID}/threads/thread-1/run-log`);
    expect(firstUrl.searchParams.get("hostId")).toBe("host-a");
    expect(firstUrl.searchParams.get("after")).toBeNull();
    expect(secondUrl.searchParams.get("after")).toBe("0");
    expect(secondUrl.searchParams.get("hostId")).toBe("host-a");
  });

  it("uses the global threads run-log path for a conversation without a project", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json(page({ entries: [entry(0)], nextPosition: 0 }))),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useConversationRunLog({
        threadId: "thread-1",
        state: "finished",
        updatedAt: AT,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    const url = requestUrl(fetchMock.mock.calls[0]?.[0] ?? "");
    expect(url.pathname).toBe("/api/t3/threads/thread-1/run-log");
    expect(url.search).toBe("");
  });

  it("polls for new entries while the conversation is working and stops on unmount", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body =
        after === null
          ? page({ entries: [entry(0)], nextPosition: 0 })
          : page({ entries: [entry(4)], nextPosition: 4 });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => useConversationRunLog(conversationTarget({ state: "working" })));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.entries.map((item) => item.position)).toEqual([0]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_RUN_LOG_POLL_INTERVAL_MS);
    });
    expect(result.current.entries.map((item) => item.position)).toEqual([0, 4]);
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_RUN_LOG_POLL_INTERVAL_MS * 2);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refreshes when the conversation state or updatedAt changes", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body =
        after === null
          ? page({ entries: [entry(0)], nextPosition: 0 })
          : page({ entries: [entry(5)], nextPosition: 5 });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ target }: { readonly target: ConversationRunLogTarget }) => useConversationRunLog(target),
      { initialProps: { target: conversationTarget({ state: "working", updatedAt: AT }) } },
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.entries.map((item) => item.position)).toEqual([0]);

    rerender({ target: conversationTarget({ state: "finished", updatedAt: LATER }) });
    await waitFor(() => {
      expect(result.current.entries.map((item) => item.position)).toEqual([0, 5]);
    });
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);
  });
});
