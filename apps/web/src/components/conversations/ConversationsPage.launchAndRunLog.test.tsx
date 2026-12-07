import type { ProjectT3Thread } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskMentionsContext } from "../../domain/task-mentions";
import {
  fetchIdeaT3Threads,
  fetchProjectT3ThreadMessages,
  startProjectT3Thread,
  updateProjectT3Thread,
} from "../../services/t3";
import { saveConversationTaskSeed } from "./conversation-model";
import { ConversationsPage } from "./ConversationsPage";
import {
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
  THREAD_ID,
  THREAD_ROUTE,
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

describe("ConversationsPage URL launch params and Run log drawer (BIT-274, #BIT-349)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(cleanupConversationsTestEnv);

  it("opens the new conversation composer directly when ?new=1 is in the URL (BIT-274)", async () => {
    mockReady([], [PROJECT, GARDEN]);
    window.history.replaceState(null, "", "/projects/GAR/conversations?new=1");

    renderPage({ name: "project_conversations", projectKey: "GAR" }, [PROJECT, GARDEN]);

    expect(await screen.findByRole("heading", { name: "New planning conversation" })).toBeInTheDocument();
    expect(screen.getByLabelText("Project")).toHaveValue(GARDEN.id);
    expect(screen.getByLabelText("First message of the new conversation")).toHaveValue("");
  });

  it("seeds task code and description into the first prompt and links the task in the right rail (BIT-274)", async () => {
    mockReady();
    saveConversationTaskSeed({
      code: "BIT-168",
      title: "Add a full-page task detail view",
      description: "The task detail modal has outgrown a dialog.",
      status: "in_progress",
    });
    window.history.replaceState(null, "", "/projects/BIT/conversations?new=1&discuss=BIT-168");

    const created = makeThread({
      id: "01940000-0000-7000-8000-0000000000f9",
      threadId: "thread-discuss-168",
      title: "#BIT-168: Add a full-page task detail view",
      mode: "planning",
    });
    vi.mocked(startProjectT3Thread).mockResolvedValue(created);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: created,
      messages: [
        message(
          0,
          "user",
          "#BIT-168: Add a full-page task detail view\n\nThe task detail modal has outgrown a dialog.\n\nBreak this into steps.",
        ),
        message(1, "assistant", "Here is a step-by-step breakdown."),
      ],
      nextPosition: 1,
      hasMore: false,
    });

    const resolveMention = (code: string) =>
      code === "BIT-168"
        ? { code: "BIT-168", title: "Add a full-page task detail view", status: "in_progress" as const }
        : undefined;

    const user = userEvent.setup();
    const { rerender } = render(
      <TaskMentionsContext.Provider value={resolveMention}>
        <ConversationsPage
          route={{ name: "project_conversations", projectKey: "BIT" }}
          projects={[PROJECT]}
          isProjectsLoading={false}
          taskSource={NO_TASKS}
          onProjectsChanged={NO_RELOAD}
        />
      </TaskMentionsContext.Provider>,
    );

    const promptBox = await screen.findByLabelText("First message of the new conversation");
    expect(promptBox).toHaveValue(
      "#BIT-168: Add a full-page task detail view\n\nThe task detail modal has outgrown a dialog.\n\n",
    );

    const composingRail = screen.getByRole("complementary", { name: "Conversation details" });
    const composingLinked = within(composingRail).getByRole("list", { name: "Linked tasks" });
    const composingTaskLink = within(composingLinked).getByRole("link", {
      name: /BIT-168.*Add a full-page task detail view/,
    });
    expect(composingTaskLink).toHaveAttribute("href", "/tasks/BIT-168");

    await user.type(promptBox, "Break this into steps.");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    expect(startProjectT3Thread).toHaveBeenCalledWith(PROJECT.id, {
      prompt:
        "#BIT-168: Add a full-page task detail view\n\nThe task detail modal has outgrown a dialog.\n\nBreak this into steps.",
      mode: "planning",
      workspaceStrategy: "root",
    });
    expect(window.location.pathname).toBe(`/projects/BIT/conversations/${created.id}`);
    expect(window.location.search).toBe("");

    rerender(
      <TaskMentionsContext.Provider value={resolveMention}>
        <ConversationsPage
          route={{ name: "project_conversations", projectKey: "BIT", threadId: created.id }}
          projects={[PROJECT]}
          isProjectsLoading={false}
          taskSource={NO_TASKS}
          onProjectsChanged={NO_RELOAD}
        />
      </TaskMentionsContext.Provider>,
    );

    expect(await screen.findByText("Here is a step-by-step breakdown.")).toBeInTheDocument();

    const renamed: ProjectT3Thread = { ...created, title: "Task detail layout plan", titleSource: "manual" };
    vi.mocked(updateProjectT3Thread).mockResolvedValueOnce(renamed);
    await user.click(screen.getByRole("button", { name: "Rename conversation" }));
    const titleInput = screen.getByLabelText("Conversation title");
    await user.clear(titleInput);
    await user.type(titleInput, "Task detail layout plan{Enter}");
    expect(await screen.findByRole("heading", { name: "Task detail layout plan" })).toBeInTheDocument();

    const activeRail = screen.getByRole("complementary", { name: "Conversation details" });
    const activeLinked = within(activeRail).getByRole("list", { name: "Linked tasks" });
    expect(
      within(activeLinked).getByRole("link", { name: /BIT-168.*Add a full-page task detail view/ }),
    ).toHaveAttribute("href", "/tasks/BIT-168");
  });

  it("opens the Run log drawer from the conversation header, renders grouped entries, and closes cleanly (#BIT-349)", async () => {
    const thread = makeThread({ hostId: "host-a" });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [message(0, "user", "Check the environment")],
      nextPosition: 0,
      hasMore: false,
    });
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({
          runId: thread.id,
          entries: [
            { position: 0, kind: "user", label: "You", text: "Check the environment", at: TIMESTAMP },
            { position: 1, kind: "command", label: "Ran command", text: "node -v", at: TIMESTAMP },
            { position: 2, kind: "command", label: "Ran command", text: "pnpm -v", at: LATER },
            { position: 3, kind: "assistant", label: "Agent", text: "All versions look good.", at: LATER },
          ],
          nextPosition: 3,
          hasMore: false,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const user = userEvent.setup();
      renderPage(THREAD_ROUTE);

      const trigger = await screen.findByRole("button", { name: "Run log" });
      expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      await user.click(trigger);

      const drawer = await screen.findByTestId("run-log-drawer");
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(await within(drawer).findByText("All versions look good.")).toBeInTheDocument();

      const commandToggle = within(drawer).getByRole("button", { name: /Ran 2 commands/ });
      expect(commandToggle).toHaveAttribute("aria-expanded", "false");
      await user.click(commandToggle);
      expect(commandToggle).toHaveAttribute("aria-expanded", "true");
      expect(within(drawer).getByText("node -v")).toBeInTheDocument();
      expect(within(drawer).getByText("pnpm -v")).toBeInTheDocument();

      const firstInput = fetchMock.mock.calls[0]?.[0];
      const requestedUrl =
        firstInput instanceof Request
          ? firstInput.url
          : firstInput instanceof URL
            ? firstInput.href
            : (firstInput ?? "");
      expect(requestedUrl).toBe(`/api/t3/projects/${PROJECT.id}/threads/${thread.threadId}/run-log?hostId=host-a`);

      await user.click(within(drawer).getByRole("button", { name: "Close run log" }));
      expect(screen.queryByTestId("run-log-drawer")).toBeNull();
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens the Run log drawer for a project-less conversation and shows the empty state (#BIT-349)", async () => {
    const ideaThread: ProjectT3Thread = {
      id: THREAD_ID,
      t3ProjectId: "t3-ideas",
      threadId: "idea-thread-1",
      hostId: "host-ideas",
      title: "Check the environment",
      link: "https://t3.example/threads/idea-thread-1",
      state: "finished",
      model: "claude-opus-5-5",
      workspaceStrategy: "root",
      startedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };
    mockReady([]);
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [ideaThread], projectIds: [] });
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: ideaThread,
      messages: [],
      nextPosition: null,
      hasMore: false,
    });
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({
          runId: ideaThread.id,
          entries: [],
          nextPosition: null,
          hasMore: false,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const user = userEvent.setup();
      renderPage({ name: "conversations", threadId: ideaThread.id });

      await user.click(await screen.findByRole("button", { name: "Run log" }));

      const drawer = await screen.findByTestId("run-log-drawer");
      expect(await within(drawer).findByText("This conversation has no run transcript yet.")).toBeInTheDocument();
      const firstInput = fetchMock.mock.calls[0]?.[0];
      const requestedUrl =
        firstInput instanceof Request
          ? firstInput.url
          : firstInput instanceof URL
            ? firstInput.href
            : (firstInput ?? "");
      expect(requestedUrl).toBe("/api/t3/threads/idea-thread-1/run-log?hostId=host-ideas");

      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("run-log-drawer")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
