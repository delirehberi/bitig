import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmWorkQueue, type WorkQueueConfirmResult } from "../../services/work-queue";
import { ConversationTaskGroup } from "./ConversationTaskGroup";
import { draft, PROJECT } from "./helpers/drafts";
import type { ConversationTaskSource } from "./useTaskReview";

vi.mock("../../services/work-queue", () => ({ confirmWorkQueue: vi.fn() }));

const FIRST = draft(1, 1);
const SECOND = draft(2, 2);

function makeSource(tasks = [FIRST, SECOND]) {
  return {
    tasks,
    updateTask: vi.fn<ConversationTaskSource["updateTask"]>().mockResolvedValue(FIRST),
    resyncTasks: vi.fn<ConversationTaskSource["resyncTasks"]>().mockResolvedValue(),
  };
}

function renderGroup(source: ConversationTaskSource) {
  render(<ConversationTaskGroup tasks={source.tasks} projects={[PROJECT]} source={source} />);
  return userEvent.setup();
}

function card(code: string) {
  return within(screen.getByRole("article", { name: `Task ${code}` }));
}

describe("ConversationTaskGroup (BIT-275)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("approves only the tasks left selected", async () => {
    const source = makeSource();
    const user = renderGroup(source);

    await user.click(screen.getByRole("checkbox", { name: "Select BIT-2" }));
    await user.click(screen.getByRole("button", { name: "Approve selected (1)" }));

    expect(source.updateTask.mock.calls).toEqual([[FIRST.id, { pendingApproval: null, status: "todo" }]]);
  });

  it("saves an edited title and description", async () => {
    const source = makeSource([FIRST]);
    const user = renderGroup(source);

    await user.click(card("BIT-1").getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Task title"));
    await user.type(screen.getByLabelText("Task title"), "Sharper title");
    await user.type(screen.getByLabelText("Task description"), "Why it matters");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(source.updateTask).toHaveBeenCalledWith(FIRST.id, { title: "Sharper title", description: "Why it matters" });
    expect(screen.queryByLabelText("Task title")).not.toBeInTheDocument();
  });

  it("keeps the person's text when saving fails", async () => {
    const source = makeSource([FIRST]);
    source.updateTask.mockRejectedValue(new Error("Server is down"));
    const user = renderGroup(source);

    await user.click(card("BIT-1").getByRole("button", { name: "Edit" }));
    await user.type(screen.getByLabelText("Task title"), " v2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Server is down");
    expect(screen.getByLabelText("Task title")).toHaveValue("Draft 1 v2");
  });

  it("rejects a task by archiving it", async () => {
    const source = makeSource([FIRST]);
    const user = renderGroup(source);

    await user.click(card("BIT-1").getByRole("button", { name: "Reject" }));

    expect(source.updateTask).toHaveBeenCalledWith(FIRST.id, { status: "archived" });
  });

  it("approves and queues through the work queue, reporting a task left out", async () => {
    const source = makeSource([FIRST]);
    vi.mocked(confirmWorkQueue).mockResolvedValue({ queue: { entries: [] } } as unknown as WorkQueueConfirmResult);
    const user = renderGroup(source);

    await user.click(card("BIT-1").getByRole("button", { name: "Approve and queue" }));

    expect(confirmWorkQueue).toHaveBeenCalledWith({
      prompt: "Queue BIT-1",
      items: ["BIT-1"],
      approvals: ["BIT-1"],
      overrides: [],
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("was not queued");
    expect(source.resyncTasks).toHaveBeenCalled();
  });
});
