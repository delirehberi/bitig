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
import type { ConversationsRoute } from "../../routing/router";
import {
  fetchProjectT3ThreadMessages,
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3ProjectMappings,
  sendProjectT3Message,
  startProjectT3Thread,
} from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { CONVERSATION_SEEN_STORAGE_KEY } from "./conversation-model";
import { ConversationsPage } from "./ConversationsPage";
import { CONVERSATION_POLL_INTERVAL_MS } from "./useConversationMessages";

vi.mock("../../services/t3", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    T3ApiError: actual.T3ApiError,
    fetchProjectT3ThreadMessages: vi.fn(),
    fetchProjectT3Threads: vi.fn(),
    fetchT3Capabilities: vi.fn(),
    fetchT3Connection: vi.fn(),
    fetchT3Hosts: vi.fn(),
    fetchT3ProjectMappings: vi.fn(),
    sendProjectT3Message: vi.fn(),
    startProjectT3Thread: vi.fn(),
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

function renderPage(route: ConversationsRoute, projects: Project[] = [PROJECT]) {
  return render(<ConversationsPage route={route} projects={projects} isProjectsLoading={false} />);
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
        isProjectsLoading={false}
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
        isProjectsLoading={false}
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
        isProjectsLoading={false}
      />,
    );
    expect(await screen.findByText("New findings.")).toBeInTheDocument();
    expect(localStorage.getItem(CONVERSATION_SEEN_STORAGE_KEY)).toContain(LATER);

    rerender(<ConversationsPage route={ALL_ROUTE} projects={[PROJECT]} isProjectsLoading={false} />);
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
});
