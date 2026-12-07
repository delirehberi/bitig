import type { Task } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskCard } from "./TaskCard";
import { TaskDetailModal } from "./TaskDetailModal";
import { TaskList } from "./TaskList";
import { PROJECT, renderModal, TASK } from "./detail-modal/test-helpers";

describe("TaskDetailModal", () => {
  it.each(["todo", "in_progress", "done"] as const)("archives %s tasks", async (status) => {
    const task = { ...TASK, status };
    const handlers = renderModal(task);
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(handlers.onArchive).toHaveBeenCalledWith(task);
  });

  it("hides Archive for already archived tasks", () => {
    renderModal({ ...TASK, status: "archived" });
    expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
  });

  it.each(["todo", "in_progress", "done", "archived"] as const)(
    "moves %s tasks to Backlog",
    async (status) => {
      const task = { ...TASK, status };
      const handlers = renderModal(task);
      await userEvent.click(screen.getByRole("button", { name: "Move to Backlog" }));
      expect(handlers.onMoveToBacklog).toHaveBeenCalledWith(task);
    },
  );

  it("does not offer to move an existing Backlog task again", () => {
    renderModal({ ...TASK, status: "todo", pendingApproval: true });
    expect(screen.queryByRole("button", { name: "Move to Backlog" })).not.toBeInTheDocument();
  });

  it("renders nothing without a task", () => {
    renderModal(null);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the task details", () => {
    renderModal();

    expect(screen.getByRole("dialog", { name: "Write documentation" })).toBeInTheDocument();
    expect(screen.getByText("Cover the REST API")).toBeInTheDocument();
    expect(screen.getByText("Bitig App")).toBeInTheDocument();
    expect(screen.getByText("In Progress")).toBeInTheDocument();
    expect(screen.getByText("high")).toBeInTheDocument();
    expect(screen.getByText("2026-02-01")).toBeInTheDocument();
    expect(screen.getByText("#docs")).toBeInTheDocument();
    expect(screen.getByText("#api")).toBeInTheDocument();
  });

  it("displays startedAt, completedAt, lead time, and active time spent", () => {
    const nowMs = Date.now();
    const createdIso = new Date(nowMs - 120 * 60_000).toISOString();
    const startedIso = new Date(nowMs - 90 * 60_000).toISOString();
    const completedIso = new Date(nowMs - 5 * 60_000).toISOString();
    renderModal({
      ...TASK,
      status: "done",
      createdAt: createdIso,
      startedAt: startedIso,
      completedAt: completedIso,
      updatedAt: completedIso,
    });

    expect(screen.getByText("Time spent")).toBeInTheDocument();
    expect(screen.getByText("Started")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Started 30m after creation")).toBeInTheDocument();
    expect(screen.getByText("Completed in 1h 25m")).toBeInTheDocument();
    expect(screen.getByText("2 hours ago")).toBeInTheDocument();
    expect(screen.getByText("1 hour ago")).toBeInTheDocument();
    expect(screen.getAllByText("5 minutes ago")).toHaveLength(2);
  });

  it("displays LLM actor attribution and activity history across modal, card, and list", () => {
    const markedTask: Task = {
      ...TASK,
      status: "done",
      createdAt: "2026-01-01T10:00:00.000Z",
      startedAt: "2026-01-01T10:30:00.000Z",
      completedAt: "2026-01-01T12:00:00.000Z",
      updatedAt: "2026-01-01T12:00:00.000Z",
      createdBy: "claude",
      startedBy: "antigravity",
      completedBy: "codex",
      updatedBy: "codex",
      activity: [
        {
          action: "created",
          actor: "claude",
          timestamp: "2026-01-01T10:00:00.000Z",
          toStatus: "todo",
        },
        {
          action: "status_changed",
          actor: "antigravity",
          timestamp: "2026-01-01T10:30:00.000Z",
          fromStatus: "todo",
          toStatus: "in_progress",
        },
        {
          action: "dependency_override",
          actor: "codex",
          timestamp: "2026-01-01T12:00:00.000Z",
          fromStatus: "in_progress",
          toStatus: "done",
          blockedBy: ["BIT-3", "BIT-4"],
        },
        {
          action: "completed",
          actor: "codex",
          timestamp: "2026-01-01T12:00:00.000Z",
          fromStatus: "in_progress",
          toStatus: "done",
        },
      ],
    };

    const { unmount } = render(
      <FeatureFlagsProvider mode="local">
        <TaskDetailModal
          task={markedTask}
          projects={[PROJECT]}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByRole("region", { name: "Activity (4)" })).toBeInTheDocument();
    expect(screen.getByText("created task")).toBeInTheDocument();
    expect(screen.getByText("moved from To Do to In Progress")).toBeInTheDocument();
    expect(screen.getByText("completed despite unfinished BIT-3, BIT-4")).toBeInTheDocument();
    expect(screen.getByText("completed task")).toBeInTheDocument();
    expect(screen.getAllByText("claude")).toHaveLength(2);
    expect(screen.getAllByText("antigravity")).toHaveLength(2);
    expect(screen.getAllByText("codex")).toHaveLength(4);
    unmount();

    const { unmount: unmountCard } = render(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={markedTask}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.getByTitle("Last touched by codex")).toHaveTextContent("codex");
    unmountCard();

    render(
      <TaskList
        tasks={[markedTask]}
        projects={[PROJECT]}
        onView={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onComplete={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );
    expect(screen.getByTitle("Last touched by codex")).toHaveTextContent("codex");
  });

  it("shows what the task needs from a human and clears it", async () => {
    const onNeedsHumanResolve = vi.fn();
    render(
      <FeatureFlagsProvider mode="local">
        <TaskDetailModal
          task={{ ...TASK, needsHuman: "Choose the API style" }}
          projects={[PROJECT]}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onNeedsHumanResolve={onNeedsHumanResolve}
        />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByRole("note", { name: "Needs you" })).toHaveTextContent(
      "Choose the API style",
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Mark answered" }));
    expect(onNeedsHumanResolve).toHaveBeenCalledWith(expect.objectContaining({ id: TASK.id }));
  });

  it("asks a person to approve an agent-created task, and approves or rejects it", async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn();
    const onDelete = vi.fn();
    render(
      <FeatureFlagsProvider mode="local">
        <TaskDetailModal
          task={{ ...TASK, pendingApproval: true }}
          projects={[PROJECT]}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDelete={onDelete}
          onComplete={vi.fn()}
          onApprove={onApprove}
        />
      </FeatureFlagsProvider>,
    );

    const note = screen.getByRole("note", { name: "Awaiting approval" });
    await user.click(within(note).getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ id: TASK.id }));
    await user.click(within(note).getByRole("button", { name: "Reject" }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: TASK.id }));
  });

  it("shows no approval note for an approved task", () => {
    renderModal();
    expect(screen.queryByRole("note", { name: "Awaiting approval" })).not.toBeInTheDocument();
  });

  it("shows no needs-human note for a task that needs nobody", () => {
    renderModal();
    expect(screen.queryByRole("note", { name: "Needs you" })).not.toBeInTheDocument();
  });

  it("hides retired Nostr visibility details", () => {
    renderModal(TASK, "cloudflare");
    expect(screen.queryByText(/nip-44/i)).not.toBeInTheDocument();
  });

  it("hides Complete for done tasks", () => {
    renderModal({ ...TASK, status: "done" });
    expect(screen.queryByRole("button", { name: /complete/i })).not.toBeInTheDocument();
  });

  it("invokes the action handlers", async () => {
    const user = userEvent.setup();
    const handlers = renderModal();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Complete" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(handlers.onEdit).toHaveBeenCalledWith(TASK);
    expect(handlers.onComplete).toHaveBeenCalledWith(TASK);
    expect(handlers.onDelete).toHaveBeenCalledWith(TASK);
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape, the close button and the backdrop but not on content clicks", async () => {
    const user = userEvent.setup();
    const handlers = renderModal();

    await user.click(screen.getByText("Cover the REST API"));
    expect(handlers.onClose).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(handlers.onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("dialog"));
    expect(handlers.onClose).toHaveBeenCalledTimes(3);
  });
});
