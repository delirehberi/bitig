import { buildProjectT3LaunchPrompt, buildProjectT3PlanningContext } from "@bitig/core";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchProjectT3ThreadMessages } from "../../services/t3";
import { CONVERSATION_SEEN_STORAGE_KEY } from "./conversation-model";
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
  THREAD_ID,
  THREAD_ROUTE,
} from "./conversations-test-helpers";
import { CONVERSATION_POLL_INTERVAL_MS } from "./useConversationMessages";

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

describe("ConversationsPage transcript, polling, and unread state (BIT-272)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(cleanupConversationsTestEnv);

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
    expect(screen.getByTestId("conversation-state")).toHaveTextContent("working \u00b7 claude-opus-5-5");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS);
    });

    expect(await screen.findByText("All checks passed.")).toBeInTheDocument();
    expect(screen.getByTestId("conversation-state")).toHaveTextContent("finished \u00b7 claude-opus-5-5");
    expect(fetchProjectT3ThreadMessages).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS * 2);
    });
    expect(fetchProjectT3ThreadMessages).toHaveBeenCalledTimes(2);
  });

  it("renders a proposed plan as a Plan document, not an agent reply (BIT-426)", async () => {
    const thread = makeThread();
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValueOnce({
      thread,
      messages: [
        message(0, "user", "Plan the migration"),
        message(1, "plan", "## Migration plan\n\n1. Add the column"),
      ],
      nextPosition: 1,
      hasMore: false,
    });

    renderPage(THREAD_ROUTE);

    const messages = await screen.findByRole("list", { name: "Messages" });
    expect(within(messages).getByText("Plan", { selector: "span" })).toBeInTheDocument();
    expect(within(messages).queryByText("Agent")).not.toBeInTheDocument();
    expect(within(messages).getByRole("heading", { name: "Migration plan" })).toBeInTheDocument();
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
    const past = makeThread({
      id: "01940000-0000-7000-8000-0000000000c1",
      threadId: "past",
      title: "Plan the milestone",
    });
    const other = makeThread({
      id: "01940000-0000-7000-8000-0000000000c2",
      threadId: "other",
      title: "Check the environment",
      updatedAt: "2026-11-02T10:00:00.000Z",
    });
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
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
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
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByText("New findings.")).toBeInTheDocument();
    expect(localStorage.getItem(CONVERSATION_SEEN_STORAGE_KEY)).toContain(LATER);

    rerender(
      <ConversationsPage
        route={ALL_ROUTE}
        projects={[PROJECT]}
        isProjectsLoading={false}
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
      />,
    );
    expect(await screen.findByRole("list", { name: "Conversation list" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Unread" })).not.toBeInTheDocument();
  });

  it("lists conversations of every mapped project with their project chips", async () => {
    mockReady(
      [
        makeThread({ title: "Plan the screen" }),
        makeThread({
          id: "01940000-0000-7000-8000-0000000000d1",
          threadId: "garden",
          projectId: GARDEN.id,
          title: "Water the beds",
        }),
      ],
      [PROJECT, GARDEN],
    );

    renderPage(ALL_ROUTE, [PROJECT, GARDEN]);

    const list = await screen.findByRole("list", { name: "Conversation list" });
    expect(within(list).getByText("GAR")).toBeInTheDocument();
    expect(within(list).getByText("BIT")).toBeInTheDocument();
  });
});
