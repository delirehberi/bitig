import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { PROJECT_A, PROJECT_B, stubApi, TASK_A, TASK_B } from "./test-helpers/dashboard-fixtures";

describe("Dashboard routing", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
    vi.restoreAllMocks();
  });

  it("keeps the page after a reload", async () => {
    window.history.replaceState(null, "", "/projects");
    stubApi({});
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
  });

  it("puts the nav section in the URL", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/tasks");

    await user.click(within(nav).getByRole("link", { name: "Tasks" }));
    expect(window.location.pathname).toBe("/tasks");
  });

  it("restores the project filter from the URL and keeps it in sync", async () => {
    window.history.replaceState(null, "", `/tasks?project=${PROJECT_A.id}`);
    stubApi({ projects: [PROJECT_A, PROJECT_B], tasks: [TASK_A, TASK_B] });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Alpha task")).toBeInTheDocument();
    expect(screen.queryByText("Beta task")).not.toBeInTheDocument();
    // Filtered to a single project: the card does not repeat the project name badge
    const card = screen.getByText("Alpha task").closest("article");
    if (!card) throw new Error("expected task card article");
    expect(within(card).queryByText("Alpha")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/project:/i), PROJECT_B.id);
    expect(await screen.findByText("Beta task")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("project")).toBe(PROJECT_B.id);

    // Selecting "All Projects" shows the project name badge on cards again
    await user.selectOptions(screen.getByLabelText(/project:/i), "");
    const allCard = screen.getByText("Alpha task").closest("article");
    if (!allCard) throw new Error("expected task card article");
    expect(within(allCard).getByText("Alpha")).toBeInTheDocument();
  });

  it("filters to tasks that need a human, from the URL and the toggle", async () => {
    const flagged = { ...TASK_B, needsHuman: "Pick a launch date" };
    window.history.replaceState(null, "", "/tasks?needs=human");
    stubApi({ projects: [PROJECT_A, PROJECT_B], tasks: [TASK_A, flagged] });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Beta task")).toBeInTheDocument();
    expect(screen.queryByText("Alpha task")).not.toBeInTheDocument();
    expect(screen.getByText("Pick a launch date")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: /needs you \(1\)/i });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(toggle);
    expect(await screen.findByText("Alpha task")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("needs")).toBeNull();
  });

  it("lists tasks that need a human in the overview inbox and opens them", async () => {
    stubApi({
      projects: [PROJECT_A],
      tasks: [
        TASK_A,
        {
          ...TASK_A,
          id: "01940000-0000-7000-8000-0000000000a2",
          title: "Blocked task",
          needsHuman: "Approve the plan",
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);

    const inbox = await screen.findByRole("region", { name: /Needs you/ });
    expect(await within(inbox).findByText("Approve the plan")).toBeInTheDocument();
    expect(within(inbox).queryByText("Alpha task")).not.toBeInTheDocument();
    await user.click(within(inbox).getByRole("link", { name: "Answer: Blocked task" }));
    expect(window.location.pathname).toBe("/app");
    expect(new URLSearchParams(window.location.search).get("task")).toBe("01940000-0000-7000-8000-0000000000a2");
    expect(await screen.findByRole("dialog", { name: "Blocked task" })).toBeInTheDocument();
  });

  it("filters to tasks awaiting approval, from the URL and the toggle, and approves one", async () => {
    const pending = { ...TASK_B, pendingApproval: true };
    window.history.replaceState(null, "", "/tasks?awaiting=approval");
    stubApi({ projects: [PROJECT_A, PROJECT_B], tasks: [TASK_A, pending] });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Beta task")).toBeInTheDocument();
    expect(screen.queryByText("Alpha task")).not.toBeInTheDocument();

    const card = screen.getByText("Beta task").closest("article");
    if (!card) throw new Error("expected task card article");
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patchCall?.[0]).toContain(`/api/tasks/${TASK_B.id}`);
      expect(JSON.parse(patchCall?.[1]?.body as string)).toEqual({ pendingApproval: null, status: "todo" });
    });

    const toggle = screen.getByRole("button", { name: /awaiting approval \(\d\)/i });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(toggle);
    expect(await screen.findByText("Alpha task")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("awaiting")).toBeNull();
  });

  it("lists Backlog tasks in their own overview section, and approves one there", async () => {
    stubApi({
      projects: [PROJECT_A],
      tasks: [
        { ...TASK_A, status: "done", completedAt: new Date().toISOString() },
        {
          ...TASK_A,
          id: "01940000-0000-7000-8000-0000000000a3",
          title: "Agent idea",
          pendingApproval: true,
          needsHuman: "Worth it?",
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);

    const approvals = await screen.findByRole("region", { name: "Backlog approvals" });
    expect(within(approvals).getByText("Agent idea")).toBeInTheDocument();
    const needsYou = screen.getByRole("region", { name: /Needs you/ });
    expect(within(needsYou).queryByText("Agent idea")).not.toBeInTheDocument();

    await user.click(within(approvals).getByRole("button", { name: /^Approve/ }));
    await waitFor(() => {
      const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patchCall?.[0]).toContain("/api/tasks/01940000-0000-7000-8000-0000000000a3");
      expect(JSON.parse(patchCall?.[1]?.body as string)).toEqual({ pendingApproval: null, status: "todo" });
    });
  });

  it("opens a project's tasks from the Projects page", async () => {
    window.history.replaceState(null, "", "/projects");
    stubApi({ projects: [PROJECT_A, PROJECT_B], tasks: [TASK_A, TASK_B] });
    const user = userEvent.setup();
    render(<App />);

    const [, betaViewTasks] = await screen.findAllByRole("button", { name: /view tasks/i });
    if (!betaViewTasks) throw new Error("expected a View tasks button for Beta");
    await user.click(betaViewTasks);

    expect(await screen.findByText("Beta task")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/tasks");
    expect(new URLSearchParams(window.location.search).get("project")).toBe(PROJECT_B.id);
  });

  it("opens a task from its code in the URL without forcing a project filter, and keeps the URL in sync", async () => {
    const coded = { ...PROJECT_B, key: "BET" };
    window.history.replaceState(null, "", "/tasks?task=bet-7");
    stubApi({ projects: [PROJECT_A, coded], tasks: [TASK_A, { ...TASK_B, number: 7, description: "Beta details" }] });
    const user = userEvent.setup();
    render(<App />);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Beta details")).toBeInTheDocument();
    // Opening a task without ?project= keeps the All Projects view behind it.
    expect(screen.getByText("Alpha task")).toBeInTheDocument();
    expect(screen.getByLabelText(/project:/i)).toHaveValue("");

    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const params = new URLSearchParams(window.location.search);
    expect(params.get("task")).toBeNull();
    expect(params.get("project")).toBeNull();

    await user.click(screen.getByText("Beta task"));
    expect(window.location.pathname).toBe("/tasks/BET-7");
    expect(await screen.findByRole("heading", { level: 1, name: "Beta task" })).toBeInTheDocument();
    expect(screen.getByText("Beta details")).toBeInTheDocument();
  });

  it("opens and edits a task from While you were away while staying on Overview", async () => {
    const coded = { ...PROJECT_B, key: "BET" };
    stubApi({
      projects: [PROJECT_A, coded],
      tasks: [
        TASK_A,
        {
          ...TASK_B,
          number: 7,
          status: "in_progress",
          description: "Beta details",
          updatedAt: "2026-03-10T11:00:00.000Z",
          startedAt: new Date().toISOString(),
        },
      ],
      lastDismissedAt: "2026-03-10T10:00:00.000Z",
    });
    const user = userEvent.setup();
    render(<App />);

    const awaySummary = await screen.findByRole("region", { name: "While you were away" });
    await user.click(within(awaySummary).getByRole("link", { name: "Beta task Open" }));

    expect(window.location.pathname).toBe("/app");
    expect(new URLSearchParams(window.location.search).get("task")).toBe("BET-7");
    const detailDialog = await screen.findByRole("dialog", { name: "Beta task" });
    expect(within(detailDialog).getByText("Beta details")).toBeInTheDocument();
    expect(within(detailDialog).getByRole("link", { name: "Open full page" })).toHaveAttribute("href", "/tasks/BET-7");

    // Clicking Edit opens the Edit Task modal on Overview
    await user.click(within(detailDialog).getByRole("button", { name: "Edit" }));
    const editDialog = await screen.findByRole("dialog", { name: "Edit Task" });
    expect(window.location.pathname).toBe("/app");
    expect(new URLSearchParams(window.location.search).get("task")).toBeNull();

    const titleInput = within(editDialog).getByLabelText(/title/i);
    await user.clear(titleInput);
    await user.type(titleInput, "Beta task updated");
    await user.click(within(editDialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(window.location.pathname).toBe("/app");
    expect(await within(awaySummary).findByRole("link", { name: "Beta task updated Open" })).toBeInTheDocument();
  });

  it("links a task without a code by its ID", async () => {
    window.history.replaceState(null, "", "/tasks");
    stubApi({ projects: [PROJECT_A], tasks: [TASK_A] });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByText("Alpha task"));
    expect(window.location.pathname).toBe(`/tasks/${TASK_A.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Alpha task" })).toBeInTheDocument();
  });

  it("shows linked tasks in both directions and opens them", async () => {
    const coded = { ...PROJECT_A, key: "BIT" };
    const target = { ...TASK_A, number: 64, title: "Signup", description: "After #BIT-63" };
    const dependency = {
      ...TASK_A,
      id: "01940000-0000-7000-8000-0000000000a5",
      number: 63,
      title: "Schema",
      status: "done",
    };
    const mentioner = {
      ...TASK_A,
      id: "01940000-0000-7000-8000-0000000000a6",
      number: 70,
      title: "Launch",
      checklist: [{ text: "Wait for #BIT-64", done: false }],
    };
    window.history.replaceState(null, "", "/tasks?task=BIT-64");
    stubApi({ projects: [coded], tasks: [target, dependency, mentioner] });
    const user = userEvent.setup();
    render(<App />);

    const dialog = await screen.findByRole("dialog");
    const mentions = within(dialog).getByRole("list", { name: "Mentions" });
    expect(within(mentions).getByRole("link")).toHaveTextContent("BIT-63Schema");
    const mentionedIn = within(dialog).getByRole("list", { name: "Mentioned in" });
    await user.click(within(mentionedIn).getByRole("link", { name: /BIT-70\s*Launch/ }));

    expect(new URLSearchParams(window.location.search).get("task")).toBe("BIT-70");
    expect(await within(screen.getByRole("dialog")).findByRole("list", { name: "Mentions" })).toHaveTextContent(
      "Signup",
    );
  });

  it("says when a linked task does not exist", async () => {
    window.history.replaceState(null, "", "/tasks?task=BIT-999");
    stubApi({ projects: [PROJECT_A], tasks: [TASK_A] });
    const user = userEvent.setup();
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No task BIT-999 was found");
    expect(screen.getByText("Alpha task")).toBeInTheDocument();
    await user.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("task")).toBeNull();
  });
});
