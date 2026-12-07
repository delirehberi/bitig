import type { AgentRunState } from "@bitig/core";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskRunActivityRow } from "./TaskRunActivityRow";
import { FIFTEEN_MIN_AGO, FIVE_MIN_AGO, NOW, makeRun, makeTask } from "./TaskRunActivityRow.fixtures";
import { mockMatchMedia, restoreMatchMedia } from "./TaskRunActivityRow.media";

describe("TaskRunActivityRow", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    restoreMatchMedia();
  });

  it("renders an animated status row while working with agent name, model, and last activity age", () => {
    mockMatchMedia(false);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("aria-live", "polite");
    expect(row).toHaveAttribute("data-state", "working");
    expect(row).toHaveAttribute("data-stuck", "false");
    expect(row).toHaveAttribute("data-motion", "animated");
    expect(row).toHaveTextContent("Claude is working…");
    expect(screen.getByTestId("task-run-activity-model")).toHaveTextContent("claude-opus-5-5");
    expect(row).toHaveTextContent("last activity");
    expect(row).toHaveTextContent("5 minutes ago");

    const dots = screen.getAllByTestId("task-run-activity-dot");
    expect(dots).toHaveLength(3);
    for (const dot of dots) {
      expect(dot.className).toContain("bitig-typing-dot");
    }
  });

  it("renders queued and waiting_subagent states with child task code", () => {
    mockMatchMedia(false);
    const task = makeTask();
    const { rerender } = render(
      <TaskRunActivityRow
        run={makeRun(task.id, "queued")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Claude is starting…");
    expect(screen.getByRole("status")).toHaveAttribute("data-motion", "animated");

    rerender(
      <TaskRunActivityRow
        run={makeRun(task.id, "waiting_subagent", { updatedAt: FIFTEEN_MIN_AGO })}
        agentName="Claude"
        waitingForCode="BIT-254"
        lastActivityAt={FIFTEEN_MIN_AGO}
        now={NOW}
      />,
    );

    const waitingRow = screen.getByRole("status");
    expect(waitingRow).toHaveTextContent("waiting for child task BIT-254…");
    expect(waitingRow).toHaveAttribute("data-stuck", "false");
    expect(waitingRow).toHaveAttribute("data-motion", "animated");
  });

  it("uses a static fallback when prefers-reduced-motion is enabled and updates on media changes", () => {
    const media = mockMatchMedia(true);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-motion", "static");
    for (const dot of screen.getAllByTestId("task-run-activity-dot")) {
      expect(dot.className).not.toContain("bitig-typing-dot");
    }

    act(() => {
      media.setMatches(false);
    });
    expect(screen.getByRole("status")).toHaveAttribute("data-motion", "animated");
    media.restore();
  });

  it("switches to a static possibly stuck warning after 10 minutes of silence on a working run", () => {
    mockMatchMedia(false);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working", { updatedAt: FIFTEEN_MIN_AGO })}
        agentName="Claude"
        lastActivityAt={FIFTEEN_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-stuck", "true");
    expect(row).toHaveAttribute("data-motion", "static");
    expect(row).toHaveTextContent("Claude is possibly stuck");
    expect(row).toHaveTextContent("15 minutes ago");
    expect(screen.queryByTestId("task-run-activity-dot")).not.toBeInTheDocument();
  });

  it.each<AgentRunState | null>(["waiting_for_approval", "finished", "failed", "stopped", "offline", null])(
    "renders nothing when run state is %s",
    (state) => {
      const task = makeTask();
      const { container } = render(
        <TaskRunActivityRow
          run={state === null ? null : makeRun(task.id, state)}
          agentName="Claude"
          lastActivityAt={FIVE_MIN_AGO}
          now={NOW}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );
});
