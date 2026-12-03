import type { RunLogEntry, RunLogPage } from "@bitig/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "./useRealtime";
import { useRunLog } from "./useRunLog";

const TASK_ID = "01a239ec-3a30-7746-9a37-a41713f5d941";
const RUN_ID = "01a23d38-998c-7080-be6e-0a53a11eed8b";
const AT = "2026-12-03T12:00:00.000Z";

function entry(position: number): RunLogEntry {
  return { position, kind: "command", label: "Ran command", at: AT };
}

function page(overrides: Partial<RunLogPage>): RunLogPage {
  return { runId: RUN_ID, entries: [], nextPosition: null, hasMore: false, ...overrides };
}

function afterParam(input: RequestInfo | URL): string | null {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  return new URL(url, "http://localhost").searchParams.get("after");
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
      const body = after === null
        ? page({ entries: [entry(0)], nextPosition: 0, hasMore: true })
        : page({ entries: [entry(1)], nextPosition: 1, hasMore: false });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useRunLog(TASK_ID));

    await waitFor(() => { expect(result.current.loading).toBe(false); });
    expect(result.current.entries.map((item) => item.position)).toEqual([0, 1]);
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);
  });

  it("stops the request in flight when unmounted, so closing the drawer stops loading", async () => {
    let aborted = false;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      init?.signal?.addEventListener("abort", () => { aborted = true; });
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderHook(() => useRunLog(TASK_ID));
    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    unmount();

    expect(aborted).toBe(true);
  });

  it("fetches only what is new after a run activity event", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const after = afterParam(input);
      const body = after === null
        ? page({ entries: [entry(0)], nextPosition: 0 })
        : page({ entries: [entry(3)], nextPosition: 3 });
      return Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useRunLog(TASK_ID));
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.activity", runId: RUN_ID, taskId: TASK_ID, activity: null });
    });

    await waitFor(() => { expect(result.current.entries.map((item) => item.position)).toEqual([0, 3]); });
    expect(requestedPositions(fetchMock)).toEqual([null, "0"]);
  });
});
