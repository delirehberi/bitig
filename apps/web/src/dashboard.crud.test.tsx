import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { stubApi } from "./test-helpers/dashboard-fixtures";

describe("Dashboard Phase 4 Integration — Projects & Tasks CRUD", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
    vi.restoreAllMocks();
  });

  it("supports creating a project", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });

    // Navigate to Projects
    await user.click(within(nav).getByRole("link", { name: "Projects" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();

    // Click New Project
    await user.click(screen.getByRole("button", { name: /new project/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New Project" })).toBeInTheDocument();

    // Fill project form
    await user.type(within(dialog).getByLabelText(/project name/i), "Bitig Core");
    await user.type(within(dialog).getByLabelText(/description/i), "Domain types and schemas");

    // Submit form
    await user.click(within(dialog).getByRole("button", { name: "Create Project" }));

    // Project card should appear
    expect(await screen.findByText("Bitig Core")).toBeInTheDocument();
    expect(screen.getByText("hobby")).toBeInTheDocument();
  });

  it("supports creating and completing a task", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject] });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });

    // Go to Tasks
    await user.click(within(nav).getByRole("link", { name: "Tasks" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();

    // Click New Task
    await user.click(screen.getByRole("button", { name: /new task/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New Task" })).toBeInTheDocument();

    // Fill task form
    await user.type(within(dialog).getByLabelText(/title/i), "Deploy to Cloudflare");
    await user.click(within(dialog).getByRole("button", { name: "Create Task" }));

    // Task card should appear
    expect(await screen.findByText("Deploy to Cloudflare")).toBeInTheDocument();

    // Complete the task
    const completeBtn = screen.getByTitle("Mark as Done");
    await user.click(completeBtn);

    // Status is updated
    await waitFor(() => {
      expect(screen.getByTitle("Mark as To Do")).toBeInTheDocument();
    });

    // Reopening "New Task" resets form fields to clean defaults
    await user.click(screen.getByRole("button", { name: /new task/i }));
    const freshDialog = await screen.findByRole("dialog");
    expect(within(freshDialog).getByLabelText(/title/i)).toHaveValue("");
    expect(within(freshDialog).getByLabelText(/description/i)).toHaveValue("");
  });

  it("uploads staged attachments when creating a task from the New Task modal", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject] });
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Tasks" }));

    await user.click(await screen.findByRole("button", { name: /new task/i }));
    const dialog = await screen.findByRole("dialog");

    await user.type(within(dialog).getByLabelText(/title/i), "Task with Spec");
    const fileInput = within(dialog).getByLabelText("Attach files");
    const specFile = new File(["# Spec\n\nDetails.\n"], "spec.md", { type: "text/markdown" });
    await user.upload(fileInput, specFile);

    expect(await within(dialog).findByText("spec.md")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Create Task" }));

    expect(await screen.findByText("Task with Spec")).toBeInTheDocument();
    expect(await screen.findByTitle("1 attachment")).toBeInTheDocument();
  });

  it("supports editing a project", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject] });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Projects" }));

    // Open the edit dialog prefilled with the project
    await user.click(await screen.findByRole("button", { name: "Edit Bitig App" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Edit Project" })).toBeInTheDocument();
    const nameInput = within(dialog).getByLabelText(/project name/i);
    expect(nameInput).toHaveValue("Bitig App");

    await user.clear(nameInput);
    await user.type(nameInput, "Bitig Platform");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(patchCall?.[0]).toContain(`/api/projects/${existingProject.id}`);
    expect(JSON.parse(patchCall?.[1]?.body as string)).toMatchObject({ name: "Bitig Platform" });
    expect(await screen.findByText("Bitig Platform")).toBeInTheDocument();
  });

  it("supports editing a task", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const existingTask = {
      id: "01940000-0000-7000-8000-000000000002",
      projectId: existingProject.id,
      title: "Write documentation",
      description: "Docs for users",
      status: "todo",
      priority: "low",
      isPublic: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject], tasks: [existingTask] });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Tasks" }));

    // Open the edit dialog prefilled with the task
    await user.click(await screen.findByRole("button", { name: "Edit Write documentation" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Edit Task" })).toBeInTheDocument();
    const titleInput = within(dialog).getByLabelText(/title/i);
    expect(titleInput).toHaveValue("Write documentation");
    // Task visibility is a Nostr concept; Cloudflare mode hides it.
    expect(within(dialog).queryByLabelText(/public task/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle("Private task (NIP-44 encrypted)")).not.toBeInTheDocument();

    // Change title and priority, then save
    await user.clear(titleInput);
    await user.type(titleInput, "Write user guide");
    await user.selectOptions(within(dialog).getByLabelText(/priority/i), "high");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // The PATCH carries the edited fields
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(patchCall?.[0]).toContain(`/api/tasks/${existingTask.id}`);
    expect(JSON.parse(patchCall?.[1]?.body as string)).toMatchObject({
      title: "Write user guide",
      priority: "high",
    });

    // The board shows the updated task
    expect(await screen.findByText("Write user guide")).toBeInTheDocument();
    expect(screen.queryByText("Write documentation")).not.toBeInTheDocument();
  });

  it("toggles between Kanban board and List views", async () => {
    const existingProject = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Bitig App",
      description: "App description",
      kind: "hobby",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const existingTask = {
      id: "01940000-0000-7000-8000-000000000002",
      projectId: existingProject.id,
      title: "Write documentation",
      description: "Docs for users",
      status: "todo",
      priority: "high",
      isPublic: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stubApi({ projects: [existingProject], tasks: [existingTask] });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Tasks" }));

    // Board view has active Kanban columns and compact archive toggle icon
    expect(await screen.findByText("To Do")).toBeInTheDocument();
    expect(screen.getByText("In Progress")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.queryByTestId("column-archived")).not.toBeInTheDocument();
    expect(screen.getByTestId("toggle-archived-tasks")).toBeInTheDocument();
    expect(screen.getByText("Write documentation")).toBeInTheDocument();

    // Switch to List view
    await user.click(screen.getByLabelText("List view"));

    // Table view with headers
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Title")).toBeInTheDocument();
    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.getByText("Priority")).toBeInTheDocument();
    expect(screen.getByText("Write documentation")).toBeInTheDocument();
  });
});
