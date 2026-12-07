import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { MockWebSocket } from "./test/setup";
import { PROJECT_A, stubApi, TASK_A } from "./test-helpers/dashboard-fixtures";

describe("Dashboard webhooks, layout, history, and realtime", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
    vi.restoreAllMocks();
  });

  it("supports creating, editing, toggling, regenerating token, and deleting a webhook", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      key: "BIT",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject] });
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Webhooks" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Webhooks" })).toBeInTheDocument();

    // Open New Webhook modal
    await user.click(screen.getByRole("button", { name: /new webhook/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New Webhook" })).toBeInTheDocument();

    // Fill webhook form with provider and custom mapping
    await user.selectOptions(within(dialog).getByLabelText(/provider/i), "jira");
    await user.type(within(dialog).getByLabelText(/webhook name/i), "Jira Issues");
    await user.selectOptions(within(dialog).getByLabelText(/default priority/i), "high");
    await user.type(within(dialog).getByLabelText(/default labels/i), "jira, incoming");
    await user.type(within(dialog).getByLabelText("bitig.title"), "issue.fields.summary");
    await user.click(within(dialog).getByRole("button", { name: "Create Webhook" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Created webhook card appears with provider, mapping, and masked URL
    expect(await screen.findByText("Jira Issues")).toBeInTheDocument();
    expect(screen.getByText("issue.fields.summary")).toBeInTheDocument();
    expect(screen.getByText(/whk_0123••••••••cdef/)).toBeInTheDocument();

    // Reveal full URL
    await user.click(screen.getByRole("button", { name: "Reveal URL for Jira Issues" }));
    expect(screen.getByText(/whk_0123456789abcdef0123456789abcdef/)).toBeInTheDocument();

    // Regenerate token
    await user.click(screen.getByRole("button", { name: "Regenerate token for Jira Issues" }));
    expect(await screen.findByText(/whk_ffffffffffffffffffffffffffffffff/)).toBeInTheDocument();

    // Toggle enabled -> disabled
    await user.click(screen.getByRole("button", { name: "Disable Jira Issues" }));
    expect(await screen.findByText("Disabled")).toBeInTheDocument();

    // Edit webhook name
    await user.click(screen.getByRole("button", { name: "Edit Jira Issues" }));
    const editDialog = await screen.findByRole("dialog");
    const nameInput = within(editDialog).getByLabelText(/webhook name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Jira Cloud Issues");
    await user.click(within(editDialog).getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("Jira Cloud Issues")).toBeInTheDocument();

    // Delete webhook
    await user.click(screen.getByRole("button", { name: "Delete Jira Cloud Issues" }));
    const deleteDialog = await screen.findByRole("dialog");
    expect(within(deleteDialog).getByRole("heading", { name: "Delete Webhook" })).toBeInTheDocument();
    await user.click(within(deleteDialog).getByRole("button", { name: "Delete Webhook" }));

    await waitFor(() => {
      expect(screen.queryByText("Jira Cloud Issues")).not.toBeInTheDocument();
    });
  });

  it("collapses and expands the left sidebar to give more space to the task chat screen", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      key: "BIT",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const existingTask = {
      id: "01940000-0000-7000-8000-000000000002",
      projectId: existingProject.id,
      number: 1,
      title: "Chat screen task",
      description: "Full-page task thread",
      status: "in_progress",
      isPublic: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    window.history.replaceState(null, "", "/tasks/BIT-1");
    stubApi({ projects: [existingProject], tasks: [existingTask] });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Chat screen task" })).toBeInTheDocument();
    expect(screen.getByTestId("task-detail-page")).toBeInTheDocument();

    const shell = screen.getByTestId("workspace-shell");
    expect(shell).toHaveAttribute("data-rail-collapsed", "false");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).not.toBeInTheDocument();

    // Collapse the left sidebar
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(shell).toHaveAttribute("data-rail-collapsed", "true");
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collapse sidebar" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(screen.getByTestId("task-detail-page")).toBeInTheDocument();

    // Expand the left sidebar again
    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(shell).toHaveAttribute("data-rail-collapsed", "false");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).not.toBeInTheDocument();
  });

  it("follows the browser back button", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Projects" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();

    window.history.back();

    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
  });

  it("redirects unknown paths to the overview", async () => {
    window.history.replaceState(null, "", "/no-such-page");
    stubApi({});
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/app");
  });

  it("updates the project tasks board and detail modal in realtime when MCP broadcasts events", async () => {
    window.history.replaceState(null, "", `/tasks?project=${PROJECT_A.id}`);
    stubApi({ projects: [PROJECT_A], tasks: [TASK_A] });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Alpha task")).toBeInTheDocument();
    const ws = MockWebSocket.instances.at(-1);
    expect(ws?.url).toContain("/api/realtime");
    ws?.open();

    const todoColumn = screen.getByTestId("column-todo");
    const inProgressColumn = screen.getByTestId("column-in_progress");

    expect(within(todoColumn).getByText("Alpha task")).toBeInTheDocument();

    // 1. MCP moves TASK_A from todo -> in_progress
    act(() => {
      ws?.receiveMessage({
        type: "task.updated",
        task: { ...TASK_A, status: "in_progress", updatedAt: "2026-10-20T12:05:00.000Z" },
      });
    });

    expect(within(todoColumn).queryByText("Alpha task")).not.toBeInTheDocument();
    expect(within(inProgressColumn).getByText("Alpha task")).toBeInTheDocument();

    // 2. MCP adds a new task to the project
    const NEW_TASK = {
      id: "01940000-0000-7000-8000-0000000000a9",
      projectId: PROJECT_A.id,
      title: "Agent created task",
      description: "Created by MCP",
      status: "todo" as const,
      isPublic: false,
      number: 2,
      createdAt: "2026-10-20T12:06:00.000Z",
      updatedAt: "2026-10-20T12:06:00.000Z",
    };
    act(() => {
      ws?.receiveMessage({
        type: "task.created",
        task: NEW_TASK,
      });
    });
    expect(within(todoColumn).getByText("Agent created task")).toBeInTheDocument();

    // 3. Click Alpha task on the board to open its full page and receive a live comment + completion
    await user.click(screen.getByText("Alpha task"));
    expect(window.location.pathname).toBe(`/tasks/${TASK_A.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Alpha task" })).toBeInTheDocument();
    expect(screen.getAllByText("In Progress").length).toBeGreaterThan(0);

    act(() => {
      ws?.receiveMessage({
        type: "comment.created",
        comment: {
          id: "01940000-0000-7000-8000-0000000000c1",
          taskId: TASK_A.id,
          body: "Finished implementation",
          authorType: "agent",
          author: "antigravity",
          createdAt: "2026-10-20T12:07:00.000Z",
        },
      });
      ws?.receiveMessage({
        type: "task.updated",
        task: { ...TASK_A, status: "done", updatedAt: "2026-10-20T12:08:00.000Z" },
      });
    });

    expect(await screen.findByText("Finished implementation")).toBeInTheDocument();
    expect(screen.getByLabelText("Change status")).toHaveValue("done");

    // Return to Tasks board to verify board column and comment badge
    await user.click(screen.getByRole("link", { name: /^Tasks$/i }));
    const doneColumnAfter = await screen.findByTestId("column-done");
    expect(within(doneColumnAfter).getByText("Alpha task")).toBeInTheDocument();
    expect(within(doneColumnAfter).getByTitle("1 comment")).toHaveTextContent("1");

    // 4. MCP deletes the comment and the badge disappears from the card
    act(() => {
      ws?.receiveMessage({
        type: "comment.deleted",
        id: "01940000-0000-7000-8000-0000000000c1",
        taskId: TASK_A.id,
      });
    });
    expect(within(doneColumnAfter).queryByTitle("1 comment")).not.toBeInTheDocument();

    // 5. MCP deletes the second task
    act(() => {
      ws?.receiveMessage({
        type: "task.deleted",
        id: NEW_TASK.id,
      });
    });
    expect(screen.queryByText("Agent created task")).not.toBeInTheDocument();
  });
});
