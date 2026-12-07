import type { ProjectT3Thread } from "@bitig/core";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchProjectT3ThreadMessages, updateProjectT3Thread } from "../../services/t3";
import { ConversationsPage } from "./ConversationsPage";
import {
  ALL_ROUTE,
  cleanupConversationsTestEnv,
  GARDEN,
  LATER,
  makeThread,
  message,
  mockReady,
  NO_RELOAD,
  NO_TASKS,
  PROJECT,
  renderPage,
  resetConversationsTestEnv,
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

describe("ConversationsPage thread management and filters (BIT-273)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(cleanupConversationsTestEnv);

  it("pins conversations to the top, renames inline in list and view, and archives into the Archived filter (BIT-273)", async () => {
    const older = makeThread({
      id: "01940000-0000-7000-8000-0000000000e1",
      threadId: "thread-older",
      title: "Older roadmap review",
      updatedAt: "2026-11-01T10:00:00.000Z",
    });
    const newer = makeThread({
      id: "01940000-0000-7000-8000-0000000000e2",
      threadId: "thread-newer",
      title: "Recent CI check",
      updatedAt: LATER,
    });
    mockReady([older, newer]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: older,
      messages: [message(0, "user", "Review the roadmap")],
      nextPosition: 0,
      hasMore: false,
    });

    const user = userEvent.setup();
    const { rerender } = renderPage(ALL_ROUTE);

    const list = await screen.findByRole("list", { name: "Conversation list" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Recent CI check");
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Older roadmap review");

    // 1. Pin older conversation -> moves to top of list
    const pinnedOlder: ProjectT3Thread = {
      ...older,
      pinnedAt: "2026-11-03T10:06:00.000Z",
    };
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce(pinnedOlder);
    await user.click(screen.getByRole("button", { name: "Pin Older roadmap review" }));
    expect(updateProjectT3Thread).toHaveBeenCalledWith(
      PROJECT.id,
      "thread-older",
      { pinned: true },
      { hostId: undefined },
    );
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Older roadmap review");
    expect(within(list).getByRole("img", { name: "Pinned" })).toBeInTheDocument();

    // 2. Rename inline from the list
    const renamedOlder: ProjectT3Thread = {
      ...pinnedOlder,
      title: "Q4 architecture plan",
      titleSource: "manual",
    };
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce(renamedOlder);
    await user.click(screen.getByRole("button", { name: "Rename Older roadmap review" }));
    const listTitleInput = screen.getByLabelText("Edit title for Older roadmap review");
    await user.clear(listTitleInput);
    await user.type(listTitleInput, "Q4 architecture plan{Enter}");
    expect(updateProjectT3Thread).toHaveBeenLastCalledWith(
      PROJECT.id,
      "thread-older",
      { title: "Q4 architecture plan" },
      { hostId: undefined },
    );
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Q4 architecture plan");

    // 3. Open the conversation and rename inline from the header
    rerender(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: older.id }}
        projects={[PROJECT]}
        isProjectsLoading={false}
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Q4 architecture plan" })).toBeInTheDocument();
    const headerRenamed: ProjectT3Thread = {
      ...renamedOlder,
      title: "Final Q4 architecture",
    };
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce(headerRenamed);
    await user.click(screen.getByRole("button", { name: "Rename conversation" }));
    const headerInput = screen.getByLabelText("Conversation title");
    await user.clear(headerInput);
    await user.type(headerInput, "Final Q4 architecture{Enter}");
    expect(await screen.findByRole("heading", { name: "Final Q4 architecture" })).toBeInTheDocument();

    // 4. Archive hides it from the default list and surfaces it under the Archived filter
    rerender(
      <ConversationsPage
        route={ALL_ROUTE}
        projects={[PROJECT]}
        isProjectsLoading={false}
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
      />,
    );
    const archivedOlder: ProjectT3Thread = {
      ...older,
      title: "Final Q4 architecture",
      titleSource: "manual",
      archivedAt: "2026-11-03T10:10:00.000Z",
      state: "stopped",
    };
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce(archivedOlder);
    await user.click(screen.getByRole("button", { name: "Archive Final Q4 architecture" }));
    expect(updateProjectT3Thread).toHaveBeenLastCalledWith(
      PROJECT.id,
      "thread-older",
      { archived: true },
      { hostId: undefined },
    );

    const activeList = screen.getByRole("list", { name: "Conversation list" });
    expect(within(activeList).queryByText("Final Q4 architecture")).not.toBeInTheDocument();
    expect(within(activeList).getByText("Recent CI check")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Archived" }));
    const archivedList = screen.getByRole("list", { name: "Conversation list" });
    expect(within(archivedList).getByText("Final Q4 architecture")).toBeInTheDocument();
    expect(within(archivedList).queryByText("Recent CI check")).not.toBeInTheDocument();

    // Unarchiving brings it back to the active list
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce({
      ...older,
      title: "Final Q4 architecture",
      titleSource: "manual",
      state: "stopped",
    });
    await user.click(screen.getByRole("button", { name: "Unarchive Final Q4 architecture" }));
    expect(screen.getByText("No archived conversations.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.getByText("Final Q4 architecture")).toBeInTheDocument();
  });

  it("filters conversations by project, mode, state, and title search (BIT-273)", async () => {
    const planningWorking = makeThread({
      id: "01940000-0000-7000-8000-0000000000f1",
      threadId: "t-plan-working",
      projectId: PROJECT.id,
      title: "Draft sprint backlog",
      mode: "planning",
      state: "working",
      updatedAt: "2026-11-03T10:04:00.000Z",
    });
    const workWaiting = makeThread({
      id: "01940000-0000-7000-8000-0000000000f2",
      threadId: "t-work-waiting",
      projectId: PROJECT.id,
      title: "Approve database migration",
      mode: "work",
      state: "waiting_for_approval",
      updatedAt: "2026-11-03T10:03:00.000Z",
    });
    const gardenIdle = makeThread({
      id: "01940000-0000-7000-8000-0000000000f3",
      threadId: "t-garden-idle",
      projectId: GARDEN.id,
      title: "Prune tomato vines",
      mode: "work",
      state: "finished",
      updatedAt: "2026-11-03T10:02:00.000Z",
    });
    mockReady([planningWorking, workWaiting, gardenIdle], [PROJECT, GARDEN]);

    const user = userEvent.setup();
    renderPage(ALL_ROUTE, [PROJECT, GARDEN]);

    const visibleTitles = () =>
      within(screen.getByRole("list", { name: "Conversation list" }))
        .getAllByRole("link")
        .map((el) => el.textContent);

    await screen.findByRole("list", { name: "Conversation list" });
    expect(visibleTitles()).toHaveLength(3);

    // Filter by project -> Garden
    await user.selectOptions(screen.getByLabelText("Filter by project"), GARDEN.id);
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Prune tomato vines");
    await user.selectOptions(screen.getByLabelText("Filter by project"), "all");

    // Filter by mode -> Planning
    await user.selectOptions(screen.getByLabelText("Filter by mode"), "planning");
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Draft sprint backlog");
    await user.selectOptions(screen.getByLabelText("Filter by mode"), "all");

    // Filter by state -> Waiting for you, Working, Idle
    await user.selectOptions(screen.getByLabelText("Filter by state"), "waiting");
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Approve database migration");

    await user.selectOptions(screen.getByLabelText("Filter by state"), "working");
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Draft sprint backlog");

    await user.selectOptions(screen.getByLabelText("Filter by state"), "idle");
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Prune tomato vines");
    await user.selectOptions(screen.getByLabelText("Filter by state"), "all");

    // Text search on titles (case-insensitive)
    await user.type(screen.getByLabelText("Search conversations"), "MIGRATION");
    expect(visibleTitles()).toHaveLength(1);
    expect(visibleTitles()[0]).toContain("Approve database migration");

    await user.clear(screen.getByLabelText("Search conversations"));
    await user.type(screen.getByLabelText("Search conversations"), "nonexistent-topic");
    expect(screen.getByText("No conversations match these filters.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(visibleTitles()).toHaveLength(3);
  });
});
