import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { stubApi, TEST_USER } from "./test-helpers/dashboard-fixtures";

describe("Dashboard Phase 4 Integration", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
    vi.restoreAllMocks();
  });

  it("navigates between Overview, Projects, and Tasks tabs", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });

    // Initially in Overview
    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();

    // Click Projects tab in primary nav
    await user.click(within(nav).getByRole("link", { name: "Projects" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new project/i })).toBeInTheDocument();

    // Click Tasks tab in primary nav
    await user.click(within(nav).getByRole("link", { name: "Tasks" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new task/i })).toBeInTheDocument();

    // Click Webhooks tab in primary nav
    await user.click(within(nav).getByRole("link", { name: "Webhooks" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Webhooks" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new webhook/i })).toBeInTheDocument();

    // Click back to Overview
    await user.click(within(nav).getByRole("link", { name: "Overview" }));
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
  });

  it("opens a completed task from the Needs you inbox without leaving the overview and archives it", async () => {
    const projectId = "01940000-0000-7000-8000-000000000041";
    const taskId = "01940000-0000-7000-8000-000000000042";
    const secondTaskId = "01940000-0000-7000-8000-000000000043";
    const createdAt = "2026-10-01T10:00:00.000Z";
    stubApi({
      projects: [
        {
          id: projectId,
          key: "REV",
          name: "Review project",
          description: "",
          kind: "hobby",
          createdAt,
          updatedAt: createdAt,
        },
      ],
      tasks: [
        {
          id: taskId,
          projectId,
          number: 7,
          title: "Check completed work",
          description: "",
          status: "done",
          isPublic: false,
          createdAt,
          updatedAt: createdAt,
          completedAt: createdAt,
        },
        {
          id: secondTaskId,
          projectId,
          number: 8,
          title: "Second completed work",
          description: "",
          status: "done",
          isPublic: false,
          createdAt,
          updatedAt: createdAt,
          completedAt: createdAt,
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);

    const review = await screen.findByRole("region", { name: /Needs you/ });
    const link = await within(review).findByRole("link", { name: "REV-7 Check completed work" });
    await user.click(link);

    expect(window.location.pathname).toBe("/app");
    expect(new URLSearchParams(window.location.search).get("task")).toBe("REV-7");
    const dialog = await screen.findByRole("dialog", { name: "Check completed work" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();

    // Archive from the task detail modal
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(window.location.pathname).toBe("/app");
    expect(new URLSearchParams(window.location.search).get("task")).toBeNull();
    await waitFor(() => {
      expect(within(review).queryByText("Check completed work")).not.toBeInTheDocument();
    });

    // Archive directly from the inbox
    await user.click(within(review).getByRole("button", { name: "Archive Second completed work" }));
    await waitFor(() => {
      expect(within(review).getByText("Nothing needs you right now.")).toBeInTheDocument();
    });
  });

  it("sends signed-out visitors to /login and back to where they were", async () => {
    window.history.replaceState(null, "", "/projects");
    stubApi({ signedIn: false });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Sign In" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/login");
    expect(new URLSearchParams(window.location.search).get("next")).toBe("/projects");
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /sign in with nostr/i }));

    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/projects");
    expect(screen.getByText(TEST_USER)).toBeInTheDocument();

    // Signing out returns to the sign-in page
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign In" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/login");
  });

  it("shows an error when no NIP-07 extension is available", async () => {
    window.history.replaceState(null, "", "/login");
    stubApi({ signedIn: false });
    vi.stubGlobal("nostr", undefined);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /sign in with nostr/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("NIP-07 Nostr extension");
    expect(window.location.pathname).toBe("/login");
  });

  it("restores an existing session without asking to sign in", async () => {
    stubApi({});
    render(<App />);

    expect(await screen.findByText(TEST_USER)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/app");
  });

  it("moves a signed-in visitor off /login", async () => {
    window.history.replaceState(null, "", "/login?next=%2Ftasks");
    stubApi({});
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/tasks");
  });

  it("ignores a next parameter that points to another site", async () => {
    window.history.replaceState(null, "", "/login?next=%2F%2Fevil.test");
    stubApi({});
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/app");
  });

  it("sends the visitor to sign in when the API rejects the session", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Primary" });
    await user.click(within(nav).getByRole("link", { name: "Projects" }));
    await user.click(await screen.findByRole("button", { name: /new project/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/project name/i), "Late project");
    // The cookie expires server-side while the page is open
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(Response.json({ error: "unauthorized" }, { status: 401 })),
    );
    await user.click(within(dialog).getByRole("button", { name: "Create Project" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Sign In" })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("next")).toBe("/projects");
  });
});
