import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchProjectT3ThreadMessages,
  fetchT3Connection,
  sendProjectT3Message,
  startProjectT3Thread,
} from "../../services/t3";
import { ConversationsPage } from "./ConversationsPage";
import {
  ALL_ROUTE,
  cleanupConversationsTestEnv,
  makeThread,
  message,
  mockReady,
  NO_RELOAD,
  NO_TASKS,
  PROJECT,
  renderPage,
  resetConversationsTestEnv,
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

describe("ConversationsPage messaging and creation (BIT-272)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(cleanupConversationsTestEnv);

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
    const created = makeThread({
      id: "01940000-0000-7000-8000-0000000000bb",
      threadId: "thread-new",
      title: "Plan the screen",
      mode: "planning",
    });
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
        taskSource={NO_TASKS}
        onProjectsChanged={NO_RELOAD}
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

    expect(sendProjectT3Message).toHaveBeenCalledWith(
      PROJECT.id,
      "thread-1",
      { body: "Now check pnpm" },
      { hostId: undefined },
    );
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

    expect(sendProjectT3Message).toHaveBeenCalledWith(
      PROJECT.id,
      "thread-1",
      {
        body: "Switch model",
        modelSelection: { providerInstanceId: "codex", model: "gpt-6-sol" },
      },
      { hostId: undefined },
    );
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

    expect(sendProjectT3Message).toHaveBeenCalledWith(
      PROJECT.id,
      "thread-1",
      { body: "Hello" },
      { hostId: "host-a" },
    );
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
    expect(screen.getByRole("status")).toHaveTextContent("Agent is working\u2026");
  });
});
