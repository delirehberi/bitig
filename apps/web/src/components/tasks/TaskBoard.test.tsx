import type { Task } from "@bitig/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskBoard } from "./TaskBoard";
import {
  FIRST,
  PROJECT,
  SECOND,
  STARTED,
  THIRD,
  dataTransfer,
  renderBoard,
  summary,
  task,
} from "./task-board/test-fixtures";

describe("TaskBoard — Backlog drops", () => {
  it("accepts a task into an empty Backlog and ignores external drops", () => {
    const onMove = vi.fn();
    renderBoard(onMove);
    const backlog = screen.getByTestId("column-backlog");
    fireEvent.drop(backlog, { dataTransfer });
    expect(onMove).not.toHaveBeenCalled();
    const card = screen.getByText(STARTED.title).closest("[data-task-id]");
    if (!card) throw new Error("source card not found");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(backlog, { dataTransfer });
    fireEvent.drop(backlog, { dataTransfer });
    expect(summary(onMove)).toEqual([[STARTED.title, { status: "todo", pendingApproval: true, order: 0 }]]);
  });

  it("reorders within Backlog without changing approval or status", () => {
    const onMove = vi.fn();
    renderBoard(onMove, [
      { ...FIRST, pendingApproval: true },
      { ...SECOND, pendingApproval: true },
    ]);
    const card = screen.getByText(FIRST.title).closest("[data-task-id]");
    if (!card) throw new Error("backlog card not found");
    const backlog = screen.getByTestId("column-backlog");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(backlog, { dataTransfer });
    expect(summary(onMove)).toEqual([[FIRST.title, { order: 2 }]]);
  });

  it.each(["todo", "in_progress", "done", "archived"] as const)("drops %s tasks into Backlog", (status) => {
    const onMove = vi.fn();
    const movedTask = task(4, 0, status);
    const backlogTask: Task = { ...FIRST, order: 2, pendingApproval: true };
    render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskBoard
          tasks={[backlogTask, movedTask]}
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
    if (status === "archived") fireEvent.click(screen.getByTestId("toggle-archived-tasks"));
    const card = screen.getByText(movedTask.title).closest("[data-task-id]");
    if (!card) throw new Error("source card not found");
    const backlog = screen.getByTestId("column-backlog");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(backlog, { dataTransfer });
    fireEvent.drop(backlog, { dataTransfer });
    expect(summary(onMove)).toEqual([[movedTask.title, { status: "todo", pendingApproval: true, order: 3 }]]);
  });
});

describe("TaskBoard — Backlog actions and promotion", () => {
  it("offers a Backlog action on cards and hides it for existing Backlog tasks", () => {
    const onMoveToBacklog = vi.fn();
    render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskBoard
          tasks={[FIRST, { ...SECOND, pendingApproval: true }]}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMoveToBacklog={onMoveToBacklog}
          onMove={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.getAllByRole("button", { name: "Move to Backlog" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Move to Backlog" }));
    expect(onMoveToBacklog).toHaveBeenCalledWith(FIRST);
  });

  it("keeps pending-approval tasks in Backlog and promotes them to Todo on drop", () => {
    const onMove = vi.fn();
    const backlogTask: Task = { ...FIRST, pendingApproval: true };
    renderBoard(onMove, [backlogTask]);

    const backlog = screen.getByTestId("column-backlog");
    const todo = screen.getByTestId("column-todo");
    expect(within(backlog).getByText("Task 1")).toBeInTheDocument();
    expect(within(todo).queryByText("Task 1")).not.toBeInTheDocument();

    const card = within(backlog).getByText("Task 1").closest("[data-task-id]");
    if (!card) throw new Error("backlog card not found");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(todo, { dataTransfer });
    fireEvent.drop(todo, { dataTransfer });
    expect(summary(onMove)).toEqual([["Task 1", { status: "todo", pendingApproval: null, order: 0 }]]);
  });
});

describe("TaskBoard — keyboard and cross-column moves", () => {
  it("moves a card down with the arrow keys on its handle", async () => {
    const onMove = vi.fn();
    renderBoard(onMove);
    screen.getByRole("button", { name: "Reorder Task 1" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(summary(onMove)).toEqual([["Task 1", { order: 1.5 }]]);
  });

  it("ignores moves past the ends of a column", async () => {
    const onMove = vi.fn();
    renderBoard(onMove);
    screen.getByRole("button", { name: "Reorder Task 1" }).focus();
    await userEvent.keyboard("{ArrowUp}");
    screen.getByRole("button", { name: "Reorder Task 3" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drops a card into another column with a new status and order", () => {
    const onMove = vi.fn();
    renderBoard(onMove);
    const card = screen.getByText("Task 2").closest("[data-task-id]");
    if (!card) throw new Error("card not found");
    const column = screen.getByTestId("column-in_progress");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(column, { dataTransfer });
    fireEvent.drop(column, { dataTransfer });
    expect(summary(onMove)).toEqual([["Task 2", { status: "in_progress", order: 1 }]]);
  });

  it("displays the comment count badge in the card bottom bar only when commentCount > 0", () => {
    renderBoard(vi.fn(), [{ ...FIRST, commentCount: 1 }, { ...SECOND, commentCount: 3 }, THIRD]);
    expect(screen.getByTitle("1 comment")).toHaveTextContent("1");
    expect(screen.getByTitle("3 comments")).toHaveTextContent("3");
    const thirdCard = screen.getByText("Task 3").closest("article");
    if (!thirdCard) throw new Error("expected Task 3 card");
    expect(thirdCard.querySelector('[title*="comment"]')).toBeNull();
  });
});
