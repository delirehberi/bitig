import { InMemoryStorage, type DependencyLinks, type Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskDetailModal } from "./TaskDetailModal";
import { PROJECT, TASK } from "./detail-modal/test-helpers";

/** Opens the modal from a button, the way the board and list titles do, and closes it on every action. */
function ModalHarness({ task }: { readonly task: Task }) {
  const [open, setOpen] = useState<Task | null>(null);
  const close = () => {
    setOpen(null);
  };
  return (
    <FeatureFlagsProvider mode="local">
      <button
        type="button"
        onClick={() => {
          setOpen(task);
        }}
      >
        Open task
      </button>
      <TaskDetailModal
        task={open}
        projects={[PROJECT]}
        onClose={close}
        onEdit={close}
        onDelete={close}
        onComplete={(t) => {
          setOpen({ ...t, status: "done" });
        }}
      />
    </FeatureFlagsProvider>
  );
}

describe("TaskDetailModal checkpoint section", () => {
  const DUPLICATE_KEY_WARNING = "Encountered two children with the same key";

  it("renders one checkpoint section across re-renders that add and remove sibling sections (#BIT-120)", async () => {
    const consoleError = vi.spyOn(console, "error");
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig" });
    const task = await storage.saveTask({ projectId: project.id, title: "Long job" });
    await storage.saveCheckpoint({
      taskId: task.id,
      stepIndex: 0,
      status: "IN_PROGRESS",
      stateSnapshot: {
        summary: "Read the code",
        modifiedArtifacts: [],
        decisionsMade: [],
        nextStepInstructions: "Fix it",
      },
    });
    const dependencies: DependencyLinks = {
      dependsOn: [{ id: TASK.id, title: TASK.title, status: "todo" }],
      dependents: [],
    };
    const modal = (props: { readonly current: Task; readonly deps?: DependencyLinks }) => (
      <FeatureFlagsProvider mode="local">
        <TaskDetailModal
          task={props.current}
          projects={[project]}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          storage={storage}
          dependencies={props.deps}
        />
      </FeatureFlagsProvider>
    );

    const { rerender } = render(modal({ current: task }));
    expect(await screen.findByText("Read the code")).toBeInTheDocument();

    // Sections appearing and disappearing shift the modal's children, which is when colliding keys leave stale copies.
    rerender(modal({ current: { ...task, needsHuman: "Approve the plan" }, deps: dependencies }));
    rerender(modal({ current: task }));
    rerender(modal({ current: { ...task, needsHuman: "Approve the fix" }, deps: dependencies }));

    expect(await screen.findByText("Read the code")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Checkpoint" })).toHaveLength(1);
    const duplicateKeyWarnings = consoleError.mock.calls.filter((args) =>
      args.some((arg) => typeof arg === "string" && arg.includes(DUPLICATE_KEY_WARNING)),
    );
    expect(duplicateKeyWarnings).toEqual([]);
    consoleError.mockRestore();
  });
});

describe("TaskDetailModal focus", () => {
  async function openFromButton() {
    const user = userEvent.setup();
    render(<ModalHarness task={TASK} />);
    const opener = screen.getByRole("button", { name: "Open task" });
    await user.click(opener);
    return { user, opener };
  }

  it("moves focus into the dialog when it opens", async () => {
    await openFromButton();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("wraps Tab and Shift+Tab inside the dialog", async () => {
    const { user } = await openFromButton();
    const close = screen.getByRole("button", { name: "Close dialog" });
    const edit = screen.getByRole("button", { name: "Edit" });

    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(edit).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();

    // Walking forward through every control never leaves the dialog
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("keeps Tab inside after Complete removes the focused button", async () => {
    const { user } = await openFromButton();
    await user.click(screen.getByRole("button", { name: "Complete" }));
    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();

    await user.tab();
    expect(screen.getByRole("button", { name: "Close dialog" })).toHaveFocus();
  });

  it.each([
    ["Escape", (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
    [
      "the close button",
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "Close dialog" })),
    ],
    [
      "the backdrop",
      (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("dialog")),
    ],
    [
      "Edit",
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "Edit" })),
    ],
    [
      "Delete",
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "Delete" })),
    ],
  ])("returns focus to the opener after closing with %s", async (_how, closeWith) => {
    const { user, opener } = await openFromButton();
    await closeWith(user);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
