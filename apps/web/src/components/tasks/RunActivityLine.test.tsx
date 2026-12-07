import type { AgentRun, RunActivity } from "@bitig/core";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { RUN_ACTIVITY_STALE_AFTER_MS } from "../../hooks/useRunActivity";
import { TaskRunActivityRow } from "./TaskRunActivityRow";
import { TaskRunBadge } from "./TaskRunBadge";
import { taskRunBadge } from "./task-run-liveness";

const TIMESTAMP = "2026-12-03T12:00:00.000Z";
const OLD_TIMESTAMP = "2026-12-03T10:00:00.000Z";
const RUN: AgentRun = {
  id: "01940000-0000-7000-8000-000000000010",
  taskId: "01940000-0000-7000-8000-000000000011",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: OLD_TIMESTAMP,
  updatedAt: OLD_TIMESTAMP,
};
const ACTIVITY: RunActivity = {
  kind: "command",
  label: "running command",
  startedAt: TIMESTAMP,
  lastEventAt: TIMESTAMP,
};

function send(activity: RunActivity | null, runId = RUN.id) {
  act(() => {
    dispatchRealtimeEvent({ type: "agent_run.activity", runId, taskId: RUN.taskId, activity });
  });
}

function renderStatus(run = RUN) {
  const badge = taskRunBadge({
    run,
    taskStatus: "in_progress",
    taskUpdatedAt: OLD_TIMESTAMP,
    now: new Date(TIMESTAMP),
  });
  return render(
    <>
      <TaskRunActivityRow run={run} agentName="Claude" lastActivityAt={OLD_TIMESTAMP} />
      {badge && <TaskRunBadge badge={badge} />}
    </>,
  );
}

describe("live task activity lines", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(TIMESTAMP);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("replaces stale status on both surfaces and updates action elapsed time", () => {
    renderStatus();
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    send(ACTIVITY);
    expect(screen.getAllByTestId("run-live-line")).toHaveLength(2);
    expect(screen.getByTestId("task-run-badge")).not.toHaveTextContent("possibly stuck");
    expect(screen.getByTestId("task-run-activity")).toHaveTextContent("running command·0s");
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByTestId("task-run-activity")).toHaveTextContent("3s");
    const timestamp = new Date().toISOString();
    send({ kind: "edit", label: "editing files", startedAt: timestamp, lastEventAt: timestamp });
    expect(screen.getByTestId("task-run-activity")).toHaveTextContent("editing files·0s");
    expect(screen.getAllByTestId("run-live-line")[0]).toHaveAttribute(
      "title",
      expect.stringContaining("Last activity just now"),
    );
  });

  it("marks both live surfaces amber when the stream reports a stuck reason", () => {
    renderStatus();
    send({ ...ACTIVITY, stuck: { reason: "command_loop", summary: "Same command failed three times", lines: [] } });
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "possibly_stuck");
    for (const line of screen.getAllByTestId("run-live-line")) {
      expect(line).toHaveAttribute("data-stuck", "command_loop");
      expect(line).toHaveClass("text-amber-800");
      expect(line).toHaveTextContent("Possibly stuck");
    }
  });

  it("clears both live lines on termination and rejects late activity until resumed", () => {
    renderStatus();
    send(ACTIVITY);
    send(null);
    send(ACTIVITY);
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.updated", run: { ...RUN, updatedAt: TIMESTAMP } });
    });
    send(ACTIVITY);
    expect(screen.getAllByTestId("run-live-line")).toHaveLength(2);
  });

  it("keeps terminal milestones unchanged and ignores another run's events", () => {
    renderStatus({ ...RUN, state: "finished" });
    send(ACTIVITY);
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("turn ended");
    expect(screen.queryByTestId("run-live-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
  });

  it("does not revive a terminated line from an older lifecycle event", () => {
    renderStatus();
    send(ACTIVITY);
    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.updated", run: { ...RUN, state: "finished", updatedAt: TIMESTAMP } });
    });
    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.updated", run: RUN });
    });
    send(ACTIVITY);
    expect(screen.queryByTestId("run-live-line")).not.toBeInTheDocument();
  });

  it("falls back when the stream is unavailable and ignores older updates", () => {
    renderStatus();
    send(ACTIVITY, "other-run");
    expect(screen.queryByTestId("run-live-line")).not.toBeInTheDocument();
    send(ACTIVITY);
    send({ ...ACTIVITY, label: "old action", lastEventAt: OLD_TIMESTAMP });
    expect(screen.queryByText("old action")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(RUN_ACTIVITY_STALE_AFTER_MS);
    });
    expect(screen.queryByTestId("run-live-line")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
  });
});
