import { T3_PERMISSION_REQUIRED_MESSAGE, T3_PERMISSION_SEND_WARNING, T3_REQUEST_UNKNOWN_MESSAGE } from "@bitig/core";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchProjectT3ThreadMessages, respondToConversationT3Request, sendProjectT3Message } from "../../services/t3";
import {
  cleanupConversationsTestEnv,
  makeThread,
  mockReady,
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
  respondToConversationT3Request: vi.fn(),
  sendProjectT3Message: vi.fn(),
}));

describe("conversation requests (#BIT-394)", () => {
  beforeEach(resetConversationsTestEnv);
  afterEach(() => {
    cleanupConversationsTestEnv();
    vi.restoreAllMocks();
  });

  function waiting() {
    const thread = makeThread({ state: "waiting_for_approval" });
    mockReady([thread]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [],
      nextPosition: null,
      hasMore: false,
      pendingQuestions: [],
    });
    return thread;
  }

  it("explains permissions, links to T3, and warns before sending a cancelling message", async () => {
    const thread = waiting();
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(sendProjectT3Message).mockResolvedValue({ ...thread, state: "working" });
    renderPage(THREAD_ROUTE);
    expect(await screen.findByText(T3_PERMISSION_REQUIRED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Answer in T3" })).toHaveAttribute("href", thread.link);
    await user.type(screen.getByLabelText(`Message for ${thread.title}`), "Continue");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(confirm).toHaveBeenCalledWith(T3_PERMISSION_SEND_WARNING);
    expect(sendProjectT3Message).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(sendProjectT3Message).toHaveBeenCalled();
  });

  it("does not call a request T3 could not read a permission", async () => {
    const thread = waiting();
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [],
      nextPosition: null,
      hasMore: false,
      pendingQuestions: [],
      pendingRequestUnreadable: true,
    });
    renderPage(THREAD_ROUTE);
    expect(await screen.findByText(T3_REQUEST_UNKNOWN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(T3_PERMISSION_REQUIRED_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Answer in T3" })).toHaveAttribute("href", thread.link);
  });

  it("answers readable questions inside the conversation", async () => {
    const thread = waiting();
    const user = userEvent.setup();
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread,
      messages: [],
      nextPosition: null,
      hasMore: false,
      pendingRequestId: "req-scope",
      pendingQuestions: [{ id: "scope", question: "Include migration?", options: [{ label: "Yes" }, { label: "No" }] }],
    });
    vi.mocked(respondToConversationT3Request).mockResolvedValue({ ...thread, state: "working" });
    renderPage(THREAD_ROUTE);
    await screen.findByText("Include migration?");
    expect(screen.queryByText(T3_PERMISSION_REQUIRED_MESSAGE)).not.toBeInTheDocument();
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: { ...thread, state: "working" },
      messages: [],
      nextPosition: null,
      hasMore: false,
      pendingQuestions: [],
    });
    await user.selectOptions(screen.getByLabelText("Include migration?"), "Yes");
    await user.click(screen.getByRole("button", { name: "Submit answer" }));
    expect(respondToConversationT3Request).toHaveBeenCalledWith(
      thread,
      { requestId: "req-scope", answers: { scope: "Yes" } },
      expect.any(AbortSignal),
    );
    expect(screen.queryByRole("button", { name: "Submit answer" })).not.toBeInTheDocument();
  });

  it("polls waiting permissions and removes the notice after T3 clears the request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const thread = waiting();
    renderPage(THREAD_ROUTE);
    await screen.findByText(T3_PERMISSION_REQUIRED_MESSAGE);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: { ...thread, state: "finished" },
      messages: [],
      nextPosition: null,
      hasMore: false,
      pendingQuestions: [],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONVERSATION_POLL_INTERVAL_MS);
    });
    expect(screen.queryByText(T3_PERMISSION_REQUIRED_MESSAGE)).not.toBeInTheDocument();
  });
});
