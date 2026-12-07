import type { Task, TaskStatus } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, type Mock } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskBoard, type TaskMove } from "./TaskBoard";
import {
  FIRST,
  PROJECT,
  SECOND,
  STARTED,
  THIRD,
  TIMESTAMP,
  renderBoard,
  task,
} from "./task-board/test-fixtures";

function renderBoardWithStatusHandler(tasks: Task[], onStatusChange: Mock<(task: Task, status: TaskStatus) => void>) {
  return (
    <FeatureFlagsProvider mode="cloudflare">
      <TaskBoard
        tasks={tasks}
        projects={[PROJECT]}
        onView={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onComplete={vi.fn()}
        onStatusChange={onStatusChange}
        onMove={vi.fn()}
      />
    </FeatureFlagsProvider>
  );
}

describe("TaskBoard — Archive all and archived column", () => {
  it("shows Archive all only when the Done column has tasks and archives every Done task", async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn<(task: Task, status: TaskStatus) => void>();
    const doneA = task(5, 0, "done");
    const doneB = task(6, 1, "done");

    const { rerender } = render(renderBoardWithStatusHandler([FIRST, STARTED], onStatusChange));
    expect(screen.queryByRole("button", { name: "Archive all" })).not.toBeInTheDocument();

    rerender(renderBoardWithStatusHandler([FIRST, STARTED, doneA, doneB], onStatusChange));
    await user.click(screen.getByRole("button", { name: "Archive all" }));
    expect(onStatusChange).toHaveBeenCalledTimes(2);
    expect(onStatusChange).toHaveBeenNthCalledWith(1, doneA, "archived");
    expect(onStatusChange).toHaveBeenNthCalledWith(2, doneB, "archived");
  });

  it("hides the archived column by default and toggles it via the archive icon button", async () => {
    const user = userEvent.setup();
    const archivedTask = task(7, 0, "archived");
    renderBoard(vi.fn(), [FIRST, STARTED, archivedTask]);

    expect(screen.queryByTestId("column-archived")).not.toBeInTheDocument();
    expect(screen.queryByText("Task 7")).not.toBeInTheDocument();

    const archiveToggle = screen.getByTestId("toggle-archived-tasks");
    expect(archiveToggle).toHaveAttribute("aria-label", "Archived tasks (1)");
    expect(archiveToggle).toHaveAttribute("aria-pressed", "false");

    await user.click(archiveToggle);
    expect(archiveToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("column-archived")).toBeInTheDocument();
    expect(screen.getByText("Task 7")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide archived tasks" }));
    expect(screen.queryByTestId("column-archived")).not.toBeInTheDocument();
  });
});

describe("TaskBoard — hidden umbrella children (#BIT-256)", () => {
  it("avoids colliding with hidden children's order values when reordering visible cards (#BIT-256)", async () => {
    const onMove = vi.fn();
    const hiddenChild: Task = { ...task(9, 1.5, "todo"), title: "Hidden child", parentId: FIRST.id };
    render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskBoard
          tasks={[FIRST, SECOND, THIRD]}
          allTasks={[FIRST, SECOND, THIRD, hiddenChild]}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMove={onMove}
        />
      </FeatureFlagsProvider>,
    );

    screen.getByRole("button", { name: "Reorder Task 1" }).focus();
    await userEvent.keyboard("{ArrowDown}");

    expect(onMove).toHaveBeenCalledTimes(1);
    const [moves] = onMove.mock.lastCall as [readonly TaskMove[]];
    expect(moves).toHaveLength(1);
    expect(moves[0]?.task.id).toBe(FIRST.id);
    expect(moves[0]?.patch.order).toBeGreaterThan(1);
    expect(moves[0]?.patch.order).toBeLessThan(2);
    expect(moves[0]?.patch.order).not.toBe(1.5);
  });

  it("shows umbrella running dot and at most two attention chips prioritized needs-you first (#BIT-256)", () => {
    const umbrella = task(1, 0, "in_progress");
    const blocker = task(2, 1, "todo");
    const childNeedsHuman: Task = { ...task(3, 2, "in_progress"), parentId: umbrella.id, needsHuman: "Need API key" };
    const childBlocked: Task = { ...task(4, 3, "todo"), parentId: umbrella.id, dependsOn: [blocker.id] };
    const childPending: Task = { ...task(5, 4, "todo"), parentId: umbrella.id, pendingApproval: true };
    const allTasks = [umbrella, blocker, childNeedsHuman, childBlocked, childPending];

    render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskBoard
          tasks={[umbrella, blocker]}
          allTasks={allTasks}
          projects={[{ ...PROJECT, key: "BIT" }]}
          agentRuns={[
            {
              id: "run-child-3",
              taskId: childNeedsHuman.id,
              t3ProjectId: PROJECT.id,
              threadId: "thread-3",
              state: "working",
              startedAt: TIMESTAMP,
              updatedAt: TIMESTAMP,
            },
          ]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMove={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByTestId("umbrella-progress-badge")).toHaveTextContent("1 of 3 running");
    expect(screen.getByTestId("umbrella-running-dot")).toBeInTheDocument();
    expect(screen.getByTestId("umbrella-attention-needs-human")).toHaveTextContent("1 needs you");
    expect(screen.getByTestId("umbrella-attention-blocked")).toHaveTextContent("1 blocked");
    expect(screen.queryByTestId("umbrella-attention-pending-approval")).not.toBeInTheDocument();
  });
});
