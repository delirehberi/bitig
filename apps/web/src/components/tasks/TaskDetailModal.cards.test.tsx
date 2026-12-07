import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskCard } from "./TaskCard";
import { TaskDetailModal } from "./TaskDetailModal";
import { TaskList } from "./TaskList";
import { PROJECT, TASK } from "./detail-modal/test-helpers";

describe("approving from cards and list rows", () => {
  it("approves from the card and rejects through the delete flow", async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn();
    const onDelete = vi.fn();
    render(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={{ ...TASK, pendingApproval: true }}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={onDelete}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onApprove={onApprove}
        />
      </FeatureFlagsProvider>,
    );

    const note = screen.getByRole("note", { name: "Awaiting approval" });
    await user.click(within(note).getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    await user.click(within(note).getByRole("button", { name: "Reject" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("badges a pending task in list rows and approves it", async () => {
    const onApprove = vi.fn();
    render(
      <FeatureFlagsProvider mode="local">
        <TaskList
          tasks={[{ ...TASK, pendingApproval: true }]}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onApprove={onApprove}
        />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByText("Awaiting approval")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: `Approve ${TASK.title}` }));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ id: TASK.id }));
  });

  it("shows no approve control once a task is approved", () => {
    render(
      <FeatureFlagsProvider mode="local">
        <TaskList
          tasks={[TASK]}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onApprove={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );

    expect(screen.queryByText("Awaiting approval")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `Approve ${TASK.title}` })).not.toBeInTheDocument();
  });
});

describe("opening the detail view", () => {
  it("calls onView from the card title only", async () => {
    const user = userEvent.setup();
    const onView = vi.fn();
    const onEdit = vi.fn();
    render(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={TASK}
          projects={[PROJECT]}
          onView={onView}
          onEdit={onEdit}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );

    await user.click(screen.getByRole("button", { name: `Edit ${TASK.title}` }));
    expect(onView).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: TASK.title }));
    expect(onView).toHaveBeenCalledWith(TASK);
  });

  it("hides the description on done and archived cards and applies skinny hover-expanding layout to archived cards", () => {
    const { rerender } = render(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={TASK}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.getByText("Cover the REST API")).toBeInTheDocument();

    rerender(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={{ ...TASK, status: "done" }}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.queryByText("Cover the REST API")).not.toBeInTheDocument();

    rerender(
      <FeatureFlagsProvider mode="local">
        <TaskCard
          task={{ ...TASK, status: "archived" }}
          projects={[PROJECT]}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.queryByText("Cover the REST API")).not.toBeInTheDocument();
    expect(screen.queryByText("#docs")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as To Do" })).toBeInTheDocument();
    const article = screen.getByRole("article");
    expect(article.className).toContain("w-4/5");
    expect(article.className).toContain("hover:w-full");
  });

  it("hides the Complete button in TaskDetailModal when a task is archived", () => {
    render(
      <FeatureFlagsProvider mode="local">
        <TaskDetailModal
          task={{ ...TASK, status: "archived" }}
          projects={[PROJECT]}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
        />
      </FeatureFlagsProvider>,
    );
    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
  });

  it("calls onView from the list row title", async () => {
    const user = userEvent.setup();
    const onView = vi.fn();
    render(
      <TaskList
        tasks={[TASK]}
        projects={[PROJECT]}
        onView={onView}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onComplete={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: TASK.title }));
    expect(onView).toHaveBeenCalledWith(TASK);
  });
});
