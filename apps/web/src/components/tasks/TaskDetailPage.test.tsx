import type { Task } from "@bitig/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as t3Service from "../../services/t3";
import {
  makeRun,
  renderTaskDetailPage,
  setupTaskDetailPageFixture,
  type TaskDetailPageFixture,
} from "./TaskDetailPage/test-helpers";

describe("TaskDetailPage", () => {
  let fixture: TaskDetailPageFixture;

  beforeEach(async () => {
    fixture = await setupTaskDetailPageFixture();
  });

  it("renders the top bar, header chips, description with subtasks first, and chronological comments and events", async () => {
    const { storage, project, task } = fixture;
    const t0 = "2026-11-07T10:00:00.000Z";
    const t1 = "2026-11-07T10:05:00.000Z";
    const t2 = "2026-11-07T10:10:00.000Z";
    const t3 = "2026-11-07T10:15:00.000Z";
    const t4 = "2026-11-07T10:20:00.000Z";

    const run = makeRun(task.id, "waiting_for_approval", {
      startedAt: t1,
      updatedAt: t4,
    });
    vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run, pendingQuestions: [] });

    vi.spyOn(storage, "getCheckpoints").mockResolvedValue([
      {
        id: "01940000-0000-7000-8000-0000000000cp",
        taskId: task.id,
        stepIndex: 0,
        status: "IN_PROGRESS",
        createdBy: "codex",
        createdAt: t2,
        stateSnapshot: {
          summary: "Added /tasks/:code route",
          modifiedArtifacts: ["router.ts"],
          decisionsMade: [],
          nextStepInstructions: "Build page shell",
        },
      },
    ]);

    vi.spyOn(storage, "getComments").mockResolvedValue([
      {
        id: "01940000-0000-7000-8000-0000000000c1",
        taskId: task.id,
        body: "Use the existing TaskModal for editing.",
        authorType: "human",
        author: "Emre",
        createdAt: t3,
      },
      {
        id: "01940000-0000-7000-8000-0000000000c2",
        taskId: task.id,
        body: "Should Archive stay in the action row?",
        authorType: "agent",
        author: "Codex",
        createdAt: t4,
      },
    ]);

    const richTask: Task = {
      ...task,
      number: 168,
      createdAt: t0,
      startedAt: t1,
      updatedAt: t4,
      needsHuman: "Should Archive stay in the action row?",
      activity: [
        { timestamp: t0, action: "created", actor: "Emre", toStatus: "todo" },
        {
          timestamp: t1,
          action: "status_changed",
          actor: "Codex",
          fromStatus: "todo",
          toStatus: "in_progress",
        },
      ],
    };

    renderTaskDetailPage(fixture, { agentRun: run }, richTask);

    // Top bar
    expect(screen.getByRole("link", { name: "Back to Tasks" })).toHaveAttribute("href", "/tasks");
    expect(screen.getByText("BIT-168")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Bitig" })).toHaveAttribute(
      "href",
      `/tasks?project=${project.id}`,
    );
    expect(screen.queryByRole("link", { name: /Open in T3/i })).not.toBeInTheDocument();

    // Header chips
    expect(
      screen.getByRole("heading", { level: 1, name: "Add a full-page task detail view" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("task-waiting-chip")).toHaveTextContent("Codex is waiting for you");

    // Description is the first message and contains subtasks
    const descArticle = screen.getByRole("article", { name: "Task description" });
    expect(
      within(descArticle).getByText("The task detail modal has outgrown a dialog."),
    ).toBeInTheDocument();
    expect(within(descArticle).getByText("Add the task page route")).toBeInTheDocument();
    expect(within(descArticle).getByText("Page shell and side rail")).toBeInTheDocument();

    // Wait for comments & checkpoints to load into the thread
    expect(await screen.findByText("Use the existing TaskModal for editing.")).toBeInTheDocument();
    expect(await screen.findByText(/Added \/tasks\/:code route/)).toBeInTheDocument();
    const highlightedQuestion = screen.getByTestId("highlighted-agent-question");
    expect(within(highlightedQuestion).getByText("Needs you")).toBeInTheDocument();
    expect(
      within(highlightedQuestion).getByText("Should Archive stay in the action row?"),
    ).toBeInTheDocument();

    // The chat is newest first: the description opens the thread, then the latest entries come first.
    const thread = screen.getByTestId("task-thread");
    const textContent = thread.textContent;
    const descIdx = textContent.indexOf("The task detail modal has outgrown a dialog.");
    const runStartIdx = textContent.indexOf("started a T3 run");
    const statusEventIdx = textContent.indexOf("moved from To Do to In Progress");
    const checkpointIdx = textContent.indexOf("Checkpoint saved: \u201cAdded /tasks/:code route\u201d");
    const humanCommentIdx = textContent.indexOf("Use the existing TaskModal for editing.");
    const agentQuestionIdx = textContent.indexOf("Should Archive stay in the action row?");

    expect(descIdx).toBeGreaterThanOrEqual(0);
    expect(statusEventIdx).toBeGreaterThan(descIdx);
    expect(agentQuestionIdx).toBeGreaterThan(descIdx);
    expect(humanCommentIdx).toBeGreaterThan(agentQuestionIdx);
    expect(checkpointIdx).toBeGreaterThan(humanCommentIdx);
    expect(runStartIdx).toBeGreaterThan(checkpointIdx);
  });

  describe("Composer Send behavior", () => {
    it("replies to a waiting agent via replyToTaskT3Run, supports Cmd/Ctrl+Enter, and offers Resolve without reply", async () => {
      const { task } = fixture;
      const user = userEvent.setup();
      const run = makeRun(task.id, "waiting_for_approval");
      vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run, pendingQuestions: [] });

      const waitingTask: Task = {
        ...task,
        needsHuman: "Should Archive stay in the action row?",
      };

      const { onNeedsHumanResolve } = renderTaskDetailPage(fixture, { agentRun: run }, waitingTask);

      const routeStrip = await screen.findByTestId("composer-route-strip");
      expect(routeStrip).toHaveTextContent("Replying to Codex");

      // Resolve without reply button in strip
      const resolveBtn = within(routeStrip).getByRole("button", { name: "Resolve without reply" });
      await user.click(resolveBtn);
      expect(onNeedsHumanResolve).toHaveBeenCalledWith(waitingTask);

      // Sending a message calls replyToTaskT3Run and resolves needsHuman
      const input = screen.getByLabelText("Message");
      await user.type(input, "Keep Archive visible.{Control>}{Enter}{/Control}");

      await waitFor(() => {
        expect(t3Service.replyToTaskT3Run).toHaveBeenCalledWith(
          task.id,
          expect.objectContaining({
            body: "Keep Archive visible.",
          }),
        );
      });
      expect(onNeedsHumanResolve).toHaveBeenCalledTimes(2);
    });

    it("posts a plain comment without interrupting or starting a run when the agent is working or absent", async () => {
      const { storage, task } = fixture;
      const user = userEvent.setup();
      const workingRun = makeRun(task.id, "working");
      vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({
        run: workingRun,
        pendingQuestions: [],
      });

      renderTaskDetailPage(fixture, { agentRun: workingRun });

      const routeStrip = await screen.findByTestId("composer-route-strip");
      expect(routeStrip).toHaveTextContent("Codex is working. This posts a comment.");

      const input = screen.getByLabelText("Message");
      await user.type(input, "Note while working");
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(await screen.findByText("Note while working")).toBeInTheDocument();
      expect(t3Service.replyToTaskT3Run).not.toHaveBeenCalled();
      const stored = await storage.getComments(task.id);
      expect(stored).toMatchObject([{ body: "Note while working", authorType: "human" }]);
    });

    it("attaches files and pasted images in the dock composer, renders them inline in the thread, and avoids duplicate uploads (BIT-170)", async () => {
      const { storage, task } = fixture;
      const user = userEvent.setup();
      renderTaskDetailPage(fixture);

      const input = screen.getByLabelText("Message");
      const pastedImage = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "thread-shot.png", {
        type: "image/png",
      });
      fireEvent.paste(input, {
        clipboardData: { files: [pastedImage] },
      });

      const stagedList = await screen.findByTestId("staged-comment-attachments");
      expect(within(stagedList).getByRole("img", { name: "thread-shot.png" })).toBeInTheDocument();

      // Ensure TaskAttachments global paste listener did not immediately upload the pasted image
      expect(await storage.getAttachments(task.id)).toHaveLength(0);

      await user.click(screen.getByRole("button", { name: "Send" }));

      const savedAttachments = await storage.getAttachments(task.id);
      expect(savedAttachments).toHaveLength(1);
      expect(savedAttachments[0]?.name).toBe("thread-shot.png");

      const thread = screen.getByTestId("task-thread");
      const inlineImg = await within(thread).findByRole("img", { name: "thread-shot.png" });
      expect(inlineImg).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
    });
  });

  describe("Action row", () => {
    it("changes status, completes, edits, archives, and opens the \u22ef menu for Move to backlog and Delete", async () => {
      const { task } = fixture;
      const user = userEvent.setup();
      const {
        onStatusChange,
        onComplete,
        onEdit,
        onArchive,
        onMoveToBacklog,
        onDelete,
      } = renderTaskDetailPage(fixture);

      const actionRow = screen.getByTestId("task-action-row");

      // Status select
      await user.selectOptions(within(actionRow).getByLabelText("Change status"), "done");
      expect(onStatusChange).toHaveBeenCalledWith(task, "done");

      // Complete
      await user.click(within(actionRow).getByRole("button", { name: "Complete" }));
      expect(onComplete).toHaveBeenCalledWith(task);

      // Edit
      await user.click(within(actionRow).getByRole("button", { name: "Edit" }));
      expect(onEdit).toHaveBeenCalledWith(task);

      // Archive
      await user.click(within(actionRow).getByRole("button", { name: "Archive" }));
      expect(onArchive).toHaveBeenCalledWith(task);

      // \u22ef menu -> Move to backlog
      await user.click(within(actionRow).getByRole("button", { name: "More actions" }));
      const menu = screen.getByRole("menu", { name: "More actions" });
      await user.click(within(menu).getByRole("menuitem", { name: "Move to backlog" }));
      expect(onMoveToBacklog).toHaveBeenCalledWith(task);
      expect(screen.queryByRole("menu", { name: "More actions" })).not.toBeInTheDocument();

      // \u22ef menu -> Delete
      await user.click(within(actionRow).getByRole("button", { name: "More actions" }));
      await user.click(
        within(screen.getByRole("menu", { name: "More actions" })).getByRole("menuitem", {
          name: "Delete",
        }),
      );
      expect(onDelete).toHaveBeenCalledWith(task);
    });

    it("shows Approve and Reject when the task is awaiting approval", async () => {
      const user = userEvent.setup();
      const pendingTask: Task = { ...fixture.task, pendingApproval: true, status: "todo" };
      const { onApprove, onDelete } = renderTaskDetailPage(fixture, {}, pendingTask);

      const actionRow = screen.getByTestId("task-action-row");
      await user.click(within(actionRow).getByRole("button", { name: "Approve" }));
      expect(onApprove).toHaveBeenCalledWith(pendingTask);

      await user.click(within(actionRow).getByRole("button", { name: "Reject" }));
      expect(onDelete).toHaveBeenCalledWith(pendingTask);
    });
  });
});
