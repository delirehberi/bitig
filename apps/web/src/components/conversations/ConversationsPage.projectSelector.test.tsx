import type { Project, ProjectT3Thread } from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoute } from "../../routing/router";
import {
  fetchIdeaT3Threads,
  fetchProjectT3ThreadMessages,
  fetchProjectT3Threads,
  fetchT3IdeasWorkspace,
  startProjectT3Thread,
} from "../../services/t3";
import { NO_PROJECT_FILTER } from "./conversation-model";
import { ConversationsPage } from "./ConversationsPage";
import {
  cleanupConversationsTestEnv,
  GARDEN,
  makeThread,
  message,
  mockReady,
  NO_RELOAD,
  NO_TASKS,
  PROJECT,
  resetConversationsTestEnv,
  TIMESTAMP,
} from "./conversations-test-helpers";

vi.mock("../../services/t3", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchIdeaT3Threads: vi.fn(),
  fetchProjectT3ThreadMessages: vi.fn(),
  fetchProjectT3Threads: vi.fn(),
  fetchT3Capabilities: vi.fn(),
  fetchT3Connection: vi.fn(),
  fetchT3Hosts: vi.fn(),
  fetchT3IdeasWorkspace: vi.fn(),
  fetchT3ProjectMappings: vi.fn(),
  sendProjectT3Message: vi.fn(),
  startProjectT3Thread: vi.fn(),
  updateProjectT3Thread: vi.fn(),
}));

function RoutedConversationsPage({ projects }: { readonly projects: readonly Project[] }) {
  const route = useRoute();
  if (route.name !== "conversations" && route.name !== "project_conversations") {
    throw new Error(`Expected conversations route, got ${route.name}`);
  }
  return (
    <ConversationsPage
      route={route}
      projects={projects}
      isProjectsLoading={false}
      taskSource={NO_TASKS}
      onProjectsChanged={NO_RELOAD}
    />
  );
}

describe("conversation panel project selector (#BIT-350)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(cleanupConversationsTestEnv);

  it("lets a person switch between projects, All projects, and No project from a project-scoped conversation without refetching", async () => {
    const bitigThread = makeThread({
      id: "01940000-0000-7000-8000-000000000351",
      threadId: "t-bitig",
      projectId: PROJECT.id,
      title: "Plan Bitig release",
      updatedAt: "2026-11-03T10:05:00.000Z",
    });
    const gardenThread = makeThread({
      id: "01940000-0000-7000-8000-000000000352",
      threadId: "t-garden",
      projectId: GARDEN.id,
      title: "Plan spring beds",
      updatedAt: "2026-11-03T10:04:00.000Z",
    });
    const ideaThread: ProjectT3Thread = {
      id: "01940000-0000-7000-8000-000000000353",
      hostId: "host-ideas",
      t3ProjectId: "t3-ideas",
      threadId: "t-idea",
      title: "Sketch a new tool",
      state: "finished",
      workspaceStrategy: "root",
      mode: "planning",
      startedAt: TIMESTAMP,
      updatedAt: "2026-11-03T10:03:00.000Z",
    };

    mockReady([bitigThread, gardenThread], [PROJECT, GARDEN]);
    vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue({
      hostId: "host-ideas",
      t3ProjectId: "t3-ideas",
      t3ProjectTitle: "bitig-ideas",
      updatedAt: TIMESTAMP,
    });
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [ideaThread], projectIds: [] });
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: bitigThread,
      messages: [message(0, "user", "Let us plan the release")],
      nextPosition: 0,
      hasMore: false,
    });

    window.history.replaceState(null, "", `/projects/BIT/conversations/${bitigThread.id}`);
    const user = userEvent.setup();
    render(<RoutedConversationsPage projects={[PROJECT, GARDEN]} />);

    expect(await screen.findByText("Let us plan the release")).toBeInTheDocument();
    const selector = screen.getByLabelText("Filter by project");
    expect(selector).toHaveValue(PROJECT.id);

    const visibleTitles = () =>
      within(screen.getByRole("list", { name: "Conversation list" }))
        .getAllByRole("link")
        .map((el) => el.textContent);

    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Plan Bitig release");
    const initialThreadFetches = vi.mocked(fetchProjectT3Threads).mock.calls.length;

    // Switch from Bitig's open conversation to Garden
    await user.selectOptions(selector, GARDEN.id);
    expect(window.location.pathname).toBe("/projects/GAR/conversations");
    expect(selector).toHaveValue(GARDEN.id);
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Plan spring beds");

    // Switch from Garden to All projects
    await user.selectOptions(selector, "all");
    expect(window.location.pathname).toBe("/conversations");
    expect(selector).toHaveValue("all");
    expect(visibleTitles()).toHaveLength(3);

    // Switch to No project (ideas) and verify New conversation pre-selects No project
    await user.selectOptions(selector, NO_PROJECT_FILTER);
    expect(window.location.pathname).toBe("/conversations");
    expect(selector).toHaveValue(NO_PROJECT_FILTER);
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Sketch a new tool");

    await user.click(screen.getByRole("button", { name: "New conversation" }));
    expect(screen.getByLabelText("Project")).toHaveValue("");

    // Switching projects did not trigger redundant thread refetches
    expect(vi.mocked(fetchProjectT3Threads).mock.calls.length).toBe(initialThreadFetches);
  });

  it("navigates to the project route when picking a project from /conversations and restores All projects on browser Back", async () => {
    const bitigThread = makeThread({
      id: "01940000-0000-7000-8000-000000000354",
      threadId: "t-bitig-2",
      projectId: PROJECT.id,
      title: "Bitig roadmap",
    });
    const gardenThread = makeThread({
      id: "01940000-0000-7000-8000-000000000355",
      threadId: "t-garden-2",
      projectId: GARDEN.id,
      title: "Garden compost",
    });
    mockReady([bitigThread, gardenThread], [PROJECT, GARDEN]);

    const user = userEvent.setup();
    render(<RoutedConversationsPage projects={[PROJECT, GARDEN]} />);

    await screen.findByRole("list", { name: "Conversation list" });
    const selector = screen.getByLabelText("Filter by project");
    expect(selector).toHaveValue("all");

    await user.selectOptions(selector, GARDEN.id);
    expect(window.location.pathname).toBe("/projects/GAR/conversations");
    expect(selector).toHaveValue(GARDEN.id);
    expect(within(screen.getByRole("list", { name: "Conversation list" })).getAllByRole("listitem")).toHaveLength(1);

    // Simulate browser Back returning to /conversations
    act(() => {
      window.history.replaceState(null, "", "/conversations");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(selector).toHaveValue("all");
    expect(within(screen.getByRole("list", { name: "Conversation list" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("lets a person recover from an unknown project route via the panel project selector", async () => {
    const bitigThread = makeThread({ title: "Bitig recovery check" });
    mockReady([bitigThread], [PROJECT, GARDEN]);
    window.history.replaceState(null, "", "/projects/NOPE/conversations");

    const user = userEvent.setup();
    render(<RoutedConversationsPage projects={[PROJECT, GARDEN]} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("No project matches NOPE");
    const selector = screen.getByLabelText("Filter by project");
    expect(selector).toHaveValue("__missing__");

    await user.selectOptions(selector, PROJECT.id);
    expect(window.location.pathname).toBe("/projects/BIT/conversations");
    expect(selector).toHaveValue(PROJECT.id);
    expect(screen.queryByText(/No project matches/)).not.toBeInTheDocument();
    expect(await screen.findByText("Bitig recovery check")).toBeInTheDocument();
  });

  it("keeps other mapped projects ready when switching project inside NewConversationPanel on a project-scoped route", async () => {
    mockReady([], [PROJECT, GARDEN]);
    const created = makeThread({
      id: "01940000-0000-7000-8000-000000000356",
      projectId: GARDEN.id,
      threadId: "t-garden-new",
      title: "Plan herb spiral",
      mode: "planning",
    });
    vi.mocked(startProjectT3Thread).mockResolvedValue(created);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: created,
      messages: [message(0, "user", "Plan herb spiral")],
      nextPosition: 0,
      hasMore: false,
    });
    window.history.replaceState(null, "", "/projects/BIT/conversations?new=1");

    const user = userEvent.setup();
    render(<RoutedConversationsPage projects={[PROJECT, GARDEN]} />);

    expect(await screen.findByRole("heading", { name: "New planning conversation" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Project"), GARDEN.id);
    await user.type(screen.getByLabelText("First message of the new conversation"), "Plan herb spiral");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    expect(startProjectT3Thread).toHaveBeenCalledWith(GARDEN.id, {
      prompt: "Plan herb spiral",
      mode: "planning",
      workspaceStrategy: "root",
    });
    expect(window.location.pathname).toBe(`/projects/GAR/conversations/${created.id}`);
  });
});
