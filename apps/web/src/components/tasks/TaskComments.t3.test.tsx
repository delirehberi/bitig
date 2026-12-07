import { InMemoryStorage, type Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { replyToTaskT3Run } from "../../services/t3";
import { TaskComments } from "./TaskComments";
import { CAPABILITIES, makeRun } from "./task-comments-test-fixtures";

vi.mock("../../services/t3", () => ({
  replyToTaskT3Run: vi.fn(),
}));

let storage: InMemoryStorage;
let task: Task;

beforeEach(async () => {
  vi.mocked(replyToTaskT3Run).mockReset();
  storage = new InMemoryStorage();
  const project = await storage.createProject({ name: "Bitig" });
  task = await storage.saveTask({ projectId: project.id, title: "Needs a key" });
});

describe("TaskComments — model picker visibility and default (BIT-119)", () => {
  it("is not shown without a run, for an offline run, or without a model list", async () => {
    const { rerender } = render(<TaskComments storage={storage} taskId={task.id} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();
    expect(screen.queryByLabelText("Reply with model")).not.toBeInTheDocument();

    rerender(
      <TaskComments
        storage={storage}
        taskId={task.id}
        t3={{ run: makeRun(task.id, "offline"), capabilities: CAPABILITIES }}
      />,
    );
    expect(screen.queryByLabelText("Reply with model")).not.toBeInTheDocument();

    rerender(
      <TaskComments storage={storage} taskId={task.id} t3={{ run: makeRun(task.id, "finished"), capabilities: [] }} />,
    );
    expect(screen.queryByLabelText("Reply with model")).not.toBeInTheDocument();
  });

  it("keeps the current model by default and comments as usual", async () => {
    const user = userEvent.setup();
    render(
      <TaskComments
        storage={storage}
        taskId={task.id}
        t3={{ run: makeRun(task.id, "waiting_for_approval"), capabilities: CAPABILITIES }}
      />,
    );
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    expect(screen.getByLabelText("Reply with model")).toHaveValue("");
    expect(screen.getByRole("option", { name: "Keep current model (claude-opus-5-5)" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("Add a comment"), "Go ahead");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Go ahead")).toBeInTheDocument();
    expect(replyToTaskT3Run).not.toHaveBeenCalled();
    expect(await storage.getComments(task.id)).toMatchObject([{ body: "Go ahead", authorType: "human" }]);
  });
});

describe("TaskComments — model switching and option encoding (BIT-119)", () => {
  it("sends a reply with the chosen model and effort, then resets to the current model", async () => {
    const user = userEvent.setup();
    const run = makeRun(task.id, "waiting_for_approval");
    vi.mocked(replyToTaskT3Run).mockResolvedValue({
      comment: {
        id: "01940000-0000-7000-8000-0000000000c1",
        taskId: task.id,
        body: "Continue on Codex",
        authorType: "human",
        createdAt: "2026-11-02T00:00:00.000Z",
      },
      switchComment: {
        id: "01940000-0000-7000-8000-0000000000c2",
        taskId: task.id,
        body: "Model switched from claude-opus-5-5 to gpt-6-sol (codex, reasoningEffort: high).",
        authorType: "agent",
        author: "bitig",
        createdAt: "2026-11-02T00:00:00.000Z",
      },
      run: { ...run, state: "working", model: "gpt-6-sol", providerInstanceId: "codex" },
    });
    render(<TaskComments storage={storage} taskId={task.id} t3={{ run, capabilities: CAPABILITIES }} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Reply with model"), "codex::gpt-6-sol");
    const effort = screen.getByLabelText("T3 reasoningEffort");
    expect(effort).toHaveValue("str:low");
    await user.selectOptions(effort, "str:high");
    await user.type(screen.getByLabelText("Add a comment"), "Continue on Codex");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(replyToTaskT3Run).toHaveBeenCalledWith(task.id, {
      body: "Continue on Codex",
      modelSelection: {
        providerInstanceId: "codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    });
    expect(await screen.findByText("Continue on Codex")).toBeInTheDocument();
    expect(screen.getByText(/Model switched from claude-opus-5-5 to gpt-6-sol/)).toBeInTheDocument();
    expect(screen.getByLabelText("Reply with model")).toHaveValue("");
    expect(screen.getByLabelText("Add a comment")).toHaveValue("");
  });
});

describe("TaskComments — option encoding and fresh session (BIT-119, BIT-165)", () => {
  it("encodes boolean options and starts each option at its default", async () => {
    const user = userEvent.setup();
    render(
      <TaskComments
        storage={storage}
        taskId={task.id}
        t3={{ run: makeRun(task.id, "finished"), capabilities: CAPABILITIES }}
      />,
    );
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Reply with model"), "claudeAgent::claude-opus-5-5");
    expect(screen.getByLabelText("T3 effort")).toHaveValue("str:medium");
    expect(screen.getByLabelText("T3 fastMode")).toHaveValue("bool:false");
    await user.selectOptions(screen.getByLabelText("T3 fastMode"), "bool:true");

    vi.mocked(replyToTaskT3Run).mockRejectedValue(new Error("The T3 thread is working."));
    await user.type(screen.getByLabelText("Add a comment"), "Faster please");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(replyToTaskT3Run).toHaveBeenCalledWith(task.id, {
      body: "Faster please",
      modelSelection: {
        providerInstanceId: "claudeAgent",
        model: "claude-opus-5-5",
        options: [
          { id: "effort", value: "medium" },
          { id: "fastMode", value: true },
        ],
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("The T3 thread is working.");
    expect(screen.getByLabelText("Add a comment")).toHaveValue("Faster please");
  });

  it("disables the picker and fresh session toggle while the thread is mid-turn", async () => {
    render(
      <TaskComments
        storage={storage}
        taskId={task.id}
        t3={{ run: makeRun(task.id, "working"), capabilities: CAPABILITIES }}
      />,
    );
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Reply with model")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Start in fresh T3 session (from checkpoint)" })).toBeDisabled();
    expect(screen.getByText(/model or session can change once the T3 thread waits/i)).toBeInTheDocument();
  });
});

describe("TaskComments — fresh checkpoint-seeded session (BIT-165)", () => {
  it("starts a fresh checkpoint-seeded T3 session when the toggle is checked, then resets it (BIT-165)", async () => {
    const user = userEvent.setup();
    const run = makeRun(task.id, "finished");
    vi.mocked(replyToTaskT3Run).mockResolvedValue({
      comment: {
        id: "01940000-0000-7000-8000-0000000000c3",
        taskId: task.id,
        body: "Start fresh from the latest checkpoint",
        authorType: "human",
        createdAt: "2026-11-02T00:00:00.000Z",
      },
      run: { ...run, id: "01940000-0000-7000-8000-000000000002", threadId: "thread-2", state: "working" },
    });
    render(<TaskComments storage={storage} taskId={task.id} t3={{ run, capabilities: [] }} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    const freshToggle = screen.getByRole("checkbox", { name: "Start in fresh T3 session (from checkpoint)" });
    expect(freshToggle).not.toBeChecked();
    await user.click(freshToggle);
    expect(freshToggle).toBeChecked();

    await user.type(screen.getByLabelText("Add a comment"), "Start fresh from the latest checkpoint");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(replyToTaskT3Run).toHaveBeenCalledWith(task.id, {
      body: "Start fresh from the latest checkpoint",
      freshSession: true,
    });
    expect(await screen.findByText("Start fresh from the latest checkpoint")).toBeInTheDocument();
    expect(freshToggle).not.toBeChecked();
    expect(screen.getByLabelText("Add a comment")).toHaveValue("");
  });
});
