import {
  buildProjectT3LaunchPrompt,
  buildProjectT3PlanningContext,
  type Project,
  type ProjectT3Thread,
  type T3ConnectionStatus,
  type T3ModelCapability,
} from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskMentionsContext } from "../../domain/task-mentions";
import { useRoute, type ConversationsRoute } from "../../routing/router";
import {
  fetchIdeaT3Threads,
  fetchProjectT3ThreadMessages,
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
  sendProjectT3Message,
  startProjectT3Thread,
  updateProjectT3Thread,
} from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { CONVERSATION_SEEN_STORAGE_KEY, NO_PROJECT_FILTER, saveConversationTaskSeed } from "./conversation-model";
import { ConversationsPage } from "./ConversationsPage";
import { CONVERSATION_POLL_INTERVAL_MS } from "./useConversationMessages";

vi.mock("../../services/t3", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    T3ApiError: actual.T3ApiError,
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
  };
});

const TIMESTAMP = "2026-11-03T10:00:00.000Z";
const LATER = "2026-11-03T10:05:00.000Z";
const THREAD_ID = "01940000-0000-7000-8000-0000000000aa";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const GARDEN: Project = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Garden",
  description: "",
  kind: "hobby",
  key: "GAR",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const CONNECTED: T3ConnectionStatus = { connected: true, expired: false };

const CAPABILITIES: T3ModelCapability[] = [
  {
    providerInstanceId: "claudeAgent",
    displayName: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    options: [{ id: "effort", values: ["low", "medium", "high"], default: "medium" }],
  },
  { providerInstanceId: "codex", displayName: "Codex", model: "gpt-6-sol" },
];

function makeThread(overrides: Partial<ProjectT3Thread> = {}): ProjectT3Thread {
  return {
    id: THREAD_ID,
    projectId: PROJECT.id,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    title: "Check the environment",
    link: "https://t3.example/threads/thread-1",
    state: "finished",
    model: "claude-opus-5-5",
    workspaceStrategy: "root",
    startedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function mockReady(threads: ProjectT3Thread[] = [], projects: Project[] = [PROJECT]): void {
  vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
  vi.mocked(fetchT3Hosts).mockResolvedValue([]);
  vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue(null);
  vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [], projectIds: [] });
  vi.mocked(fetchT3ProjectMappings).mockResolvedValue(
    projects.map((project) => ({
      projectId: project.id,
      t3ProjectId: `t3-${project.key ?? project.id}`,
      t3ProjectTitle: project.name,
      updatedAt: TIMESTAMP,
    })),
  );
  vi.mocked(fetchT3Capabilities).mockResolvedValue(CAPABILITIES);
  vi.mocked(fetchProjectT3Threads).mockImplementation((projectId) =>
    Promise.resolve(threads.filter((thread) => thread.projectId === projectId)),
  );
}

const NO_RELOAD = () => Promise.resolve();

const NO_TASKS = {
  tasks: [],
  updateTask: () => Promise.reject(new Error("no tasks in this test")),
  resyncTasks: () => Promise.resolve(),
};

function renderPage(route: ConversationsRoute, projects: Project[] = [PROJECT]) {
  return render(<ConversationsPage route={route} projects={projects} isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD} />);
}

const THREAD_ROUTE: ConversationsRoute = { name: "project_conversations", projectKey: "BIT", threadId: THREAD_ID };
const ALL_ROUTE: ConversationsRoute = { name: "conversations" };

function message(position: number, role: "user" | "assistant", text: string, truncated = false) {
  return { position, role, text, truncated, updatedAt: TIMESTAMP };
}

describe("ConversationsPage (BIT-272)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MemoryStorage.install();
    window.history.replaceState(null, "", "/conversations");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("points to Settings when T3 is not connected", async () => {
    mockReady();
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: false });

    renderPage(ALL_ROUTE);

    expect(await screen.findByText("Connect a T3 Code host in Settings to use conversations.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
  });

  it("keeps the loaded messages and reports a failed poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const thread = makeThread({ state: "working" });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages)
      .mockResolvedValueOnce({
        thread,
        messages: [message(0, "user", "Check node")],
        nextPosition: 0,
        hasMore: false,
      })
      .mockRejectedValueOnce(new Error("T3 host unreachable"));

    renderPage(THREAD_ROUTE);

    expect(await screen.findByText("Check node")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS);
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("T3 host unreachable");
    expect(screen.getByText("Check node")).toBeInTheDocument();
  });

  it("reports a project key that matches no project", async () => {
    mockReady();

    renderPage({ name: "project_conversations", projectKey: "NOPE" });

    expect(await screen.findByRole("alert")).toHaveTextContent("No project matches NOPE");
  });

  it("starts a planning conversation in the route's project and opens it", async () => {
    mockReady();
    const created = makeThread({ id: "01940000-0000-7000-8000-0000000000bb", threadId: "thread-new", title: "Plan the screen", mode: "planning" });
    vi.mocked(startProjectT3Thread).mockResolvedValue(created);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: created,
      messages: [message(0, "user", "Plan the screen"), message(1, "assistant", "Here is a plan.")],
      nextPosition: 1,
      hasMore: false,
    });
    const user = userEvent.setup();
    const { rerender } = renderPage({ name: "project_conversations", projectKey: "BIT" });

    await user.click(await screen.findByRole("button", { name: "New conversation" }));
    expect(screen.getByLabelText("Project")).toHaveValue(PROJECT.id);
    await user.type(screen.getByLabelText("First message of the new conversation"), "Plan the screen");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    expect(startProjectT3Thread).toHaveBeenCalledWith(PROJECT.id, {
      prompt: "Plan the screen",
      mode: "planning",
      workspaceStrategy: "root",
    });
    expect(window.location.pathname).toBe(`/projects/BIT/conversations/${created.id}`);

    rerender(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: created.id }}
        projects={[PROJECT]}
        isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByText("Here is a plan.")).toBeInTheDocument();
  });

  it("continues a conversation over several turns and shows the new replies", async () => {
    const thread = makeThread();
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages)
      .mockResolvedValueOnce({
        thread,
        messages: [message(0, "user", "Check node"), message(1, "assistant", "Node is v22.")],
        nextPosition: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        thread: { ...thread, state: "finished" },
        messages: [message(2, "user", "Now check pnpm"), message(3, "assistant", "pnpm is v11.")],
        nextPosition: 3,
        hasMore: false,
      });
    vi.mocked(sendProjectT3Message).mockResolvedValue({ ...thread, state: "working" });
    const user = userEvent.setup();
    renderPage(THREAD_ROUTE);

    expect(await screen.findByText("Node is v22.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Message for Check the environment"), "Now check pnpm");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(sendProjectT3Message).toHaveBeenCalledWith(PROJECT.id, "thread-1", { body: "Now check pnpm" }, undefined, undefined);
    expect(await screen.findByText("pnpm is v11.")).toBeInTheDocument();
    expect(screen.getByText("Now check pnpm")).toBeInTheDocument();
    expect(fetchProjectT3ThreadMessages).toHaveBeenLastCalledWith(
      PROJECT.id,
      "thread-1",
      expect.objectContaining({ afterPosition: 1 }),
    );
  });

  it("sends a follow-up with Ctrl+Enter and switches the model it was given", async () => {
    const thread = makeThread();
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [message(0, "assistant", "Done.")],
      nextPosition: 0,
      hasMore: false,
    });
    vi.mocked(sendProjectT3Message).mockResolvedValue({ ...thread, state: "finished", model: "gpt-6-sol" });
    const user = userEvent.setup();
    renderPage(THREAD_ROUTE);

    await screen.findByText("Done.");
    await user.selectOptions(screen.getByLabelText("Reply with model"), "codex::gpt-6-sol");
    await user.type(screen.getByLabelText("Message for Check the environment"), "Switch model");
    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(sendProjectT3Message).toHaveBeenCalledWith(PROJECT.id, "thread-1", {
      body: "Switch model",
      modelSelection: { providerInstanceId: "codex", model: "gpt-6-sol" },
    }, undefined, undefined);
  });

  it("sends follow-ups through the host the thread was started on (BIT-149)", async () => {
    const thread = makeThread({ hostId: "host-a" });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [],
      nextPosition: null,
      hasMore: false,
    });
    vi.mocked(sendProjectT3Message).mockResolvedValue(thread);
    const user = userEvent.setup();
    renderPage(THREAD_ROUTE);

    await user.type(await screen.findByLabelText("Message for Check the environment"), "Hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(sendProjectT3Message).toHaveBeenCalledWith(PROJECT.id, "thread-1", { body: "Hello" }, undefined, "host-a");
  });

  it("disables sending while the agent is working and says when it can reply", async () => {
    const thread = makeThread({ state: "working" });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [message(0, "user", "Check node")],
      nextPosition: 0,
      hasMore: false,
    });
    const user = userEvent.setup();
    renderPage(THREAD_ROUTE);

    await user.type(await screen.findByLabelText("Message for Check the environment"), "Wait");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("The agent is replying. You can send your next message when it finishes.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Agent is working…");
  });

  it("polls for new messages while the agent works and stops once it finishes (BIT-131)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const workingThread = makeThread({ state: "working" });
    mockReady([workingThread]);
    vi.mocked(fetchProjectT3ThreadMessages)
      .mockResolvedValueOnce({
        thread: workingThread,
        messages: [message(0, "user", "Check node")],
        nextPosition: 0,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        thread: makeThread({ state: "finished" }),
        messages: [message(2, "assistant", "All checks passed.")],
        nextPosition: 2,
        hasMore: false,
      });

    renderPage(THREAD_ROUTE);

    expect(await screen.findByText("Check node")).toBeInTheDocument();
    expect(screen.getByTestId("conversation-state")).toHaveTextContent("working · claude-opus-5-5");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS);
    });

    expect(await screen.findByText("All checks passed.")).toBeInTheDocument();
    expect(screen.getByTestId("conversation-state")).toHaveTextContent("finished · claude-opus-5-5");
    expect(fetchProjectT3ThreadMessages).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS * 2);
    });
    expect(fetchProjectT3ThreadMessages).toHaveBeenCalledTimes(2);
  });

  it("strips the Bitig launch header and links truncated replies (BIT-131)", async () => {
    const thread = makeThread();
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValueOnce({
      thread,
      messages: [
        message(
          0,
          "user",
          buildProjectT3LaunchPrompt({ project: PROJECT, prompt: "Check node and wrangler versions" }),
        ),
        message(3, "assistant", "Node is **v22.11.0** and Wrangler is ready.", true),
      ],
      nextPosition: 3,
      hasMore: false,
    });

    renderPage(THREAD_ROUTE);

    const messages = await screen.findByRole("list", { name: "Messages" });
    expect(within(messages).getByText("Check node and wrangler versions")).toBeInTheDocument();
    expect(within(messages).queryByText(/There is no Bitig task for this thread/i)).not.toBeInTheDocument();
    expect(within(messages).getByText("v22.11.0", { selector: "strong" })).toBeInTheDocument();
    expect(within(messages).getByRole("link", { name: "Open in T3 for the full text" })).toHaveAttribute(
      "href",
      "https://t3.example/threads/thread-1",
    );
  });

  it("renders injected planning context as a collapsed Context message and strips it from the prompt (BIT-271)", async () => {
    const planningThread = makeThread({ threadId: "thread-plan", mode: "planning", title: "What is blocked?" });
    mockReady([planningThread]);
    const context = buildProjectT3PlanningContext({
      project: { ...PROJECT, description: "Subscriptions-first planning workspace" },
      tasks: [],
    });
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValueOnce({
      thread: planningThread,
      messages: [
        message(
          0,
          "user",
          buildProjectT3LaunchPrompt({
            project: PROJECT,
            prompt: "What is blocked?",
            mode: "planning",
            context,
          }),
        ),
      ],
      nextPosition: 0,
      hasMore: false,
    });

    renderPage({ name: "project_conversations", projectKey: "BIT", threadId: planningThread.id });

    const messages = await screen.findByRole("list", { name: "Messages" });
    const [contextItem, userItem] = within(messages).getAllByRole("listitem");
    if (!contextItem || !userItem) {
      throw new Error("Expected a context item and a user item");
    }
    expect(contextItem).toHaveAttribute("data-testid", "project-t3-context-message");
    expect(within(contextItem).getByRole("button", { name: /context/i })).toHaveAttribute("aria-expanded", "false");
    expect(within(userItem).getByText("What is blocked?")).toBeInTheDocument();
    expect(within(userItem).queryByText(/Subscriptions-first planning workspace/i)).not.toBeInTheDocument();
  });

  it("shows why a failed or stopped conversation ended (BIT-132)", async () => {
    const thread = makeThread({
      state: "failed",
      stopReason: "Usage limit reached: Claude API rate limit reached. Try again later.",
    });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [],
      nextPosition: null,
      hasMore: false,
    });

    renderPage(THREAD_ROUTE);

    expect(await screen.findByTestId("conversation-stop-reason")).toHaveTextContent(
      "Usage limit reached: Claude API rate limit reached. Try again later.",
    );
  });

  it("reopens a past conversation from the list", async () => {
    const past = makeThread({ id: "01940000-0000-7000-8000-0000000000c1", threadId: "past", title: "Plan the milestone" });
    const other = makeThread({ id: "01940000-0000-7000-8000-0000000000c2", threadId: "other", title: "Check the environment", updatedAt: "2026-11-02T10:00:00.000Z" });
    mockReady([past, other]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: past,
      messages: [message(0, "user", "Let us plan the milestone")],
      nextPosition: 0,
      hasMore: false,
    });
    const user = userEvent.setup();
    const { rerender } = renderPage(ALL_ROUTE);

    const list = await screen.findByRole("list", { name: "Conversation list" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Plan the milestone");

    await user.click(within(list).getByRole("link", { name: /Plan the milestone/ }));
    expect(window.location.pathname).toBe(`/projects/BIT/conversations/${past.id}`);

    rerender(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: past.id }}
        projects={[PROJECT]}
        isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByText("Let us plan the milestone")).toBeInTheDocument();
  });

  it("shows an unread dot until the conversation is opened", async () => {
    const updated = makeThread({ updatedAt: LATER });
    mockReady([updated]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: updated,
      messages: [message(0, "assistant", "New findings.")],
      nextPosition: 0,
      hasMore: false,
    });
    const { rerender } = renderPage(ALL_ROUTE);

    expect(await screen.findByRole("img", { name: "Unread" })).toBeInTheDocument();

    rerender(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: THREAD_ID }}
        projects={[PROJECT]}
        isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByText("New findings.")).toBeInTheDocument();
    expect(localStorage.getItem(CONVERSATION_SEEN_STORAGE_KEY)).toContain(LATER);

    rerender(<ConversationsPage route={ALL_ROUTE} projects={[PROJECT]} isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD} />);
    expect(await screen.findByRole("list", { name: "Conversation list" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Unread" })).not.toBeInTheDocument();
  });

  it("lists conversations of every mapped project with their project chips", async () => {
    mockReady(
      [makeThread({ title: "Plan the screen" }), makeThread({ id: "01940000-0000-7000-8000-0000000000d1", threadId: "garden", projectId: GARDEN.id, title: "Water the beds" })],
      [PROJECT, GARDEN],
    );

    renderPage(ALL_ROUTE, [PROJECT, GARDEN]);

    const list = await screen.findByRole("list", { name: "Conversation list" });
    expect(within(list).getByText("GAR")).toBeInTheDocument();
    expect(within(list).getByText("BIT")).toBeInTheDocument();
  });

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
      undefined,
      undefined,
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
      undefined,
      undefined,
    );
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Q4 architecture plan");

    // 3. Open the conversation and rename inline from the header
    rerender(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: older.id }}
        projects={[PROJECT]}
        isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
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
    rerender(<ConversationsPage route={ALL_ROUTE} projects={[PROJECT]} isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD} />);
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
      undefined,
      undefined,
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
          isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
        />
      </TaskMentionsContext.Provider>,
    );

    const promptBox = await screen.findByLabelText("First message of the new conversation");
    expect(promptBox).toHaveValue(
      "#BIT-168: Add a full-page task detail view\n\nThe task detail modal has outgrown a dialog.\n\n",
    );

    // Linked in the right rail immediately while composing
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
          isProjectsLoading={false} taskSource={NO_TASKS} onProjectsChanged={NO_RELOAD}
        />
      </TaskMentionsContext.Provider>,
    );

    expect(await screen.findByText("Here is a step-by-step breakdown.")).toBeInTheDocument();

    // Still linked in the right rail after opening and even after renaming the thread title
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
        firstInput instanceof Request ? firstInput.url : firstInput instanceof URL ? firstInput.href : (firstInput ?? "");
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
        firstInput instanceof Request ? firstInput.url : firstInput instanceof URL ? firstInput.href : (firstInput ?? "");
      expect(requestedUrl).toBe("/api/t3/threads/idea-thread-1/run-log?hostId=host-ideas");

      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("run-log-drawer")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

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
  beforeEach(() => {
    vi.clearAllMocks();
    MemoryStorage.install();
    window.history.replaceState(null, "", "/conversations");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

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
