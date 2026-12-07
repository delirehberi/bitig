import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskBoard } from "./TaskBoard";
import { TaskCard } from "./TaskCard";
import { TaskList } from "./TaskList";
import { FIFTEEN_MIN_AGO, FIVE_MIN_AGO, NOW, ONE_HOUR_AGO, PROJECT, makeRun, makeSession, makeTask } from "./TaskRunActivityRow.fixtures";

describe("TaskCard, TaskBoard, and TaskList run badges", () => {
  const cardHandlers = {
    onView: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onComplete: vi.fn(),
    onStatusChange: vi.fn(),
  };

  it("shows working, possibly stuck, waiting for you, failed, and stopped badges with live thread age on TaskCard", () => {
    const task = makeTask();
    const { rerender } = render(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "working", { updatedAt: ONE_HOUR_AGO })}
        threadUpdatedAt={FIVE_MIN_AGO}
        now={NOW}
        {...cardHandlers}
      />,
    );

    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "working");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "working", { updatedAt: FIFTEEN_MIN_AGO })}
        threadUpdatedAt={FIFTEEN_MIN_AGO}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "possibly_stuck");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("15 minutes ago");

    for (const [state, kind, label] of [
      ["waiting_for_approval", "waiting_for_you", "waiting for you"],
      ["failed", "failed", "failed"],
      ["stopped", "stopped", "stopped"],
    ] as const) {
      rerender(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, state, { updatedAt: FIVE_MIN_AGO })}
          now={NOW}
          {...cardHandlers}
        />,
      );
      expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", kind);
      expect(screen.getByTestId("task-run-badge")).toHaveTextContent(label);
    }

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "finished", { updatedAt: FIVE_MIN_AGO })}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "turn_ended");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("turn ended");

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "offline")}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
  });

  it("wires activeSessions thread updatedAt through TaskBoard and TaskList", () => {
    const workingTask = makeTask({ id: "01940000-0000-7000-8000-000000000031", title: "Active card" });
    const stuckTask = makeTask({ id: "01940000-0000-7000-8000-000000000032", title: "Stuck card", number: 254 });
    const workingRun = makeRun(workingTask.id, "working", {
      threadId: "thread-active",
      updatedAt: ONE_HOUR_AGO,
    });
    const stuckRun = makeRun(stuckTask.id, "working", {
      id: "01940000-0000-7000-8000-000000000098",
      threadId: "thread-stuck",
      updatedAt: FIFTEEN_MIN_AGO,
    });
    const sessions = [
      makeSession(workingRun, "working", FIVE_MIN_AGO),
      makeSession(stuckRun, "working", FIFTEEN_MIN_AGO),
    ];

    const { unmount } = render(
      <TaskBoard
        tasks={[workingTask, stuckTask]}
        projects={[PROJECT]}
        agentRuns={[workingRun, stuckRun]}
        activeSessions={sessions}
        now={NOW}
        onMove={vi.fn()}
        {...cardHandlers}
      />,
    );

    const activeCard = screen.getByText("Active card").closest("article");
    const stuckCard = screen.getByText("Stuck card").closest("article");
    if (!activeCard || !stuckCard) throw new Error("expected board cards");
    expect(within(activeCard).getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(within(activeCard).getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    expect(within(stuckCard).getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(within(stuckCard).getByTestId("task-run-badge")).toHaveTextContent("15 minutes ago");

    unmount();

    render(
      <TaskList
        tasks={[workingTask, stuckTask]}
        projects={[PROJECT]}
        agentRuns={[workingRun, stuckRun]}
        activeSessions={sessions}
        now={NOW}
        {...cardHandlers}
      />,
    );

    const activeRow = screen.getByText("Active card").closest("tr");
    const stuckRow = screen.getByText("Stuck card").closest("tr");
    if (!activeRow || !stuckRow) throw new Error("expected list rows");
    expect(within(activeRow).getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(within(activeRow).getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    expect(within(stuckRow).getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(within(stuckRow).getByTestId("task-run-badge")).toHaveTextContent("15 minutes ago");
  });
});
