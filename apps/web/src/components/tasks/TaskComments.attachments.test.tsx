import { InMemoryStorage, type AgentRun, type Task } from "@bitig/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendRunControl } from "../../services/run-controls";
import { TaskAttachments } from "./TaskAttachments";
import { TaskComments, TaskComposer } from "./TaskComments";
import { CAPABILITIES, makeRun } from "./task-comments-test-fixtures";

vi.mock("../../services/run-controls", () => ({
  sendRunControl: vi.fn(),
}));

let storage: InMemoryStorage;
let task: Task;

beforeEach(async () => {
  vi.mocked(sendRunControl).mockReset();
  vi.mocked(sendRunControl).mockResolvedValue(undefined);
  storage = new InMemoryStorage();
  const project = await storage.createProject({ name: "Bitig" });
  task = await storage.saveTask({ projectId: project.id, title: "Needs a key" });
});

describe("TaskComposer — run controls on a live T3 run (BIT-287)", () => {
  it("sends the draft into the running thread in Steer mode instead of posting a comment", async () => {
    const user = userEvent.setup();
    const addComment = vi.fn();
    const run = makeRun(task.id, "working");
    render(
      <TaskComposer
        taskId={task.id}
        storage={storage}
        addComment={addComment}
        t3={{ run, capabilities: CAPABILITIES }}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Steer mode" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.type(screen.getByLabelText("Message"), "Skip item 6");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(sendRunControl).toHaveBeenCalledWith(
      task.id,
      { action: "steer", text: "Skip item 6", runId: run.id, requestId: expect.any(String) as string },
      expect.any(AbortSignal),
    );
    expect(addComment).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("offers Resume but not Steer once a paused run's turn has ended", async () => {
    const user = userEvent.setup();
    const run: AgentRun = { ...makeRun(task.id, "finished"), pauseRequested: true };
    render(
      <TaskComposer taskId={task.id} storage={storage} addComment={vi.fn()} t3={{ run, capabilities: CAPABILITIES }} />,
    );

    expect(screen.queryByRole("button", { name: "Steer mode" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(sendRunControl).toHaveBeenCalledWith(
      task.id,
      { action: "resume", runId: run.id, requestId: expect.any(String) as string },
      expect.any(AbortSignal),
    );
  });
});

async function stagePickerDropAndPaste(user: UserEvent, submit: HTMLElement): Promise<void> {
  const fileInput = screen.getByLabelText("Attach files to comment");
  const logFile = new File(["error at line 42"], "build.log", { type: "text/plain" });
  const extraFile = new File(["remove me"], "discard.txt", { type: "text/plain" });
  await user.upload(fileInput, [logFile, extraFile]);

  const stagedList = await screen.findByTestId("staged-comment-attachments");
  expect(within(stagedList).getByText("build.log")).toBeInTheDocument();
  expect(within(stagedList).getByText("discard.txt")).toBeInTheDocument();
  expect(submit).toBeEnabled();

  await user.click(within(stagedList).getByRole("button", { name: "Remove attachment discard.txt" }));
  expect(within(stagedList).queryByText("discard.txt")).not.toBeInTheDocument();

  const textarea = screen.getByLabelText("Add a comment");
  fireEvent.drop(textarea, {
    dataTransfer: { files: [new File(["# Spec\nDetails"], "spec.md", { type: "text/markdown" })] },
  });
  expect(await within(stagedList).findByText("spec.md")).toBeInTheDocument();

  const pastedPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "paste-shot.png", {
    type: "image/png",
  });
  fireEvent.paste(textarea, { clipboardData: { files: [pastedPng] } });
  const stagedImg = await within(stagedList).findByRole("img", { name: "paste-shot.png" });
  expect(stagedImg).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
}

describe("TaskComments — staging and submitting attachments (BIT-170)", () => {
  it("stages files via picker, drag-and-drop, and clipboard paste, allows removing staged files, and submits an attachment-only comment", async () => {
    const user = userEvent.setup();
    render(<TaskComments storage={storage} taskId={task.id} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    const submit = screen.getByRole("button", { name: "Comment" });
    expect(submit).toBeDisabled();
    await stagePickerDropAndPaste(user, submit);

    await user.click(submit);
    expect(screen.queryByTestId("staged-comment-attachments")).not.toBeInTheDocument();

    const savedAttachments = await storage.getAttachments(task.id);
    expect(savedAttachments.map((a) => a.name)).toEqual(["build.log", "spec.md", "paste-shot.png"]);

    const postedImg = await screen.findByRole("img", { name: "paste-shot.png" });
    expect(postedImg).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
    expect(await screen.findByRole("link", { name: "build.log" })).toBeInTheDocument();
    expect(await screen.findByText("error at line 42")).toBeInTheDocument();
  });
});

describe("TaskComments & TaskComposer — clipboard paste isolation (BIT-170)", () => {
  it("does not trigger duplicate global paste uploads in TaskAttachments when pasting into the comment box", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <TaskAttachments storage={storage} taskId={task.id} />
        <TaskComments storage={storage} taskId={task.id} />
      </div>,
    );
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();
    expect(await screen.findByText(/no attachments yet/i)).toBeInTheDocument();

    const textarea = screen.getByLabelText("Add a comment");
    const pastedImage = new File([new Uint8Array([1, 2, 3, 4])], "clipboard.png", { type: "image/png" });
    fireEvent.paste(textarea, { clipboardData: { files: [pastedImage] } });

    const stagedList = await screen.findByTestId("staged-comment-attachments");
    expect(within(stagedList).getByRole("img", { name: "clipboard.png" })).toBeInTheDocument();
    expect(await storage.getAttachments(task.id)).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await storage.getAttachments(task.id)).toHaveLength(1);
  });

  it("supports picker, drag-and-drop, and clipboard image paste in TaskComposer", async () => {
    const user = userEvent.setup();
    const addComment = vi
      .fn()
      .mockImplementation(async (body: string) => storage.addComment({ taskId: task.id, body }));
    render(<TaskComposer taskId={task.id} storage={storage} addComment={addComment} />);

    const sendBtn = screen.getByRole("button", { name: "Send" });
    expect(sendBtn).toBeDisabled();

    const pastedBlob = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "image.png", { type: "image/png" });
    fireEvent.paste(screen.getByLabelText("Message"), {
      clipboardData: {
        files: [],
        items: [{ kind: "file", type: "image/png", getAsFile: () => pastedBlob }],
      },
    });

    const stagedList = await screen.findByTestId("staged-comment-attachments");
    expect(within(stagedList).getByRole("img", { name: "image.png" })).toBeInTheDocument();
    expect(sendBtn).toBeEnabled();

    await user.click(sendBtn);
    expect(addComment).toHaveBeenCalledTimes(1);
    const savedAttachments = await storage.getAttachments(task.id);
    expect(savedAttachments).toHaveLength(1);
    expect(addComment).toHaveBeenCalledWith(`![image.png](/api/attachments/${savedAttachments[0]?.id ?? ""})`);
  });
});
