import { InMemoryStorage, type Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../../auth/auth-types";
import { TaskComments } from "./TaskComments";
import { SIGNED_IN_PROFILE, makeAuthContext } from "./task-comments-test-fixtures";

let storage: InMemoryStorage;
let task: Task;

beforeEach(async () => {
  storage = new InMemoryStorage();
  const project = await storage.createProject({ name: "Bitig" });
  task = await storage.saveTask({ projectId: project.id, title: "Needs a key" });
});

describe("TaskComments — list and basic CRUD", () => {
  it("shows comments oldest first and who wrote them", async () => {
    await storage.addComment({
      taskId: task.id,
      body: "Which key should I use?",
      authorType: "agent",
      author: "claude",
    });
    await storage.addComment({ taskId: task.id, body: "The staging one." });
    render(<TaskComments storage={storage} taskId={task.id} />);

    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Which key should I use?"),
      expect.stringContaining("The staging one."),
    ]);
    expect(screen.getByText("claude")).toBeInTheDocument();
    expect(screen.getByText("(agent)")).toBeInTheDocument();
    expect(screen.getAllByText("just now")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: /comments \(2\)/i })).toBeInTheDocument();
  });

  it("adds a comment as a person and deletes one", async () => {
    const user = userEvent.setup();
    render(<TaskComments storage={storage} taskId={task.id} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    const submit = screen.getByRole("button", { name: "Comment" });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText("Add a comment"), "Use the staging key");
    await user.click(submit);

    expect(await screen.findByText("Use the staging key")).toBeInTheDocument();
    expect(screen.getByLabelText("Add a comment")).toHaveValue("");
    const storedComments = await storage.getComments(task.id);
    expect(storedComments).toMatchObject([{ body: "Use the staging key", authorType: "human" }]);
    expect(storedComments[0]?.author).toBeUndefined();
    expect(storedComments[0]?.authorId).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Delete comment by You" }));
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();
    expect(await storage.getComments(task.id)).toEqual([]);
  });
});

describe("TaskComments — auth profile and resolve", () => {
  it("submits a comment with a signed-in profile using authorId and passes strict schema validation (BIT-143)", async () => {
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={makeAuthContext(SIGNED_IN_PROFILE)}>
        <TaskComments storage={storage} taskId={task.id} />
      </AuthContext.Provider>,
    );
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Add a comment"), "Signed-in Nostr comment");
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(await screen.findByText("Signed-in Nostr comment")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(SIGNED_IN_PROFILE.displayName)).toBeInTheDocument();
    expect(screen.getByLabelText("Add a comment")).toHaveValue("");
    expect(await storage.getComments(task.id)).toMatchObject([
      {
        body: "Signed-in Nostr comment",
        authorType: "human",
        author: SIGNED_IN_PROFILE.displayName,
        authorId: SIGNED_IN_PROFILE.id,
      },
    ]);
    expect((await storage.getTask(task.id))?.updatedBy).toBe(SIGNED_IN_PROFILE.displayName);
  });

  it("only calls onResolve when Comment & resolve is clicked, not on a regular Comment", async () => {
    const user = userEvent.setup();
    const onResolve = vi.fn();
    render(<TaskComments storage={storage} taskId={task.id} onResolve={onResolve} />);
    expect(await screen.findByText("No comments yet")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Add a comment"), "Still checking");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Still checking")).toBeInTheDocument();
    expect(onResolve).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Add a comment"), "Resolved: use the staging key");
    await user.click(screen.getByRole("button", { name: "Comment & resolve" }));
    expect(await screen.findByText("Resolved: use the staging key")).toBeInTheDocument();
    expect(onResolve).toHaveBeenCalledTimes(1);
  });
});
