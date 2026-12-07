import type { AgentRun } from "@bitig/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "./useRealtime";
import { useT3Runs } from "./useT3Runs";

const TIMESTAMP = "2026-12-03T12:00:00.000Z";
const NEWER = "2026-12-03T12:00:10.000Z";
const RUN: AgentRun = {
  id: "01940000-0000-7000-8000-000000000010",
  taskId: "01940000-0000-7000-8000-000000000011",
  hostId: "host",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

describe("T3 event-time freshness", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("updates session last activity without changing persisted run data or other hosts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({
            runs: [RUN],
            activeSessions: [
              {
                threadId: RUN.threadId,
                hostId: RUN.hostId,
                projectId: "project",
                t3ProjectId: "project",
                state: "working",
                updatedAt: TIMESTAMP,
              },
              {
                threadId: RUN.threadId,
                hostId: "another-host",
                projectId: "project",
                t3ProjectId: "project",
                state: "working",
                updatedAt: TIMESTAMP,
              },
            ],
          }),
        ),
      ),
    );
    const { result } = renderHook(() => useT3Runs());
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    const activity = { kind: "command" as const, label: "running command", startedAt: TIMESTAMP, lastEventAt: NEWER };
    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.activity", runId: RUN.id, taskId: RUN.taskId, activity });
    });
    expect(result.current.activeSessions.map((session) => session.updatedAt)).toEqual([NEWER, TIMESTAMP]);
    expect(result.current.runs).toEqual([RUN]);
    act(() => {
      dispatchRealtimeEvent({
        type: "agent_run.activity",
        runId: RUN.id,
        taskId: RUN.taskId,
        activity: { ...activity, lastEventAt: TIMESTAMP },
      });
    });
    expect(result.current.activeSessions[0]?.updatedAt).toBe(NEWER);
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.activeSessions[0]?.updatedAt).toBe(NEWER);
  });
});
