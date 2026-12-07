import { ModelSwitchRefusedError } from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import { T3McpError, type T3LiveThreadReadout } from "./client";
import { T3AgentRuntime, type T3RuntimeClient } from "./runtime";

const HOST_ID = "build-host";
const THREAD_ID = "thread-1";
const RUN = { hostId: HOST_ID, sessionId: THREAD_ID };
const SELECTION = {
  providerInstanceId: "codex",
  model: "gpt-test",
  options: [{ id: "reasoningEffort", value: "high" }],
};

function readout(overrides: Partial<T3LiveThreadReadout>): T3LiveThreadReadout {
  return { pendingRequestIds: [], pendingQuestions: [], ...overrides };
}

function setup(live: T3LiveThreadReadout = readout({})) {
  const client = {
    listModelCapabilities: vi.fn<T3RuntimeClient["listModelCapabilities"]>().mockResolvedValue([]),
    launchThread: vi.fn<T3RuntimeClient["launchThread"]>().mockResolvedValue({ threadId: THREAD_ID }),
    readThreadLiveStatus: vi.fn<T3RuntimeClient["readThreadLiveStatus"]>().mockResolvedValue(live),
    readThreadMessages: vi
      .fn<T3RuntimeClient["readThreadMessages"]>()
      .mockResolvedValue({ messages: [], recentRuns: [], nextPosition: null, hasMore: false }),
    configureThreadModel: vi.fn<T3RuntimeClient["configureThreadModel"]>().mockResolvedValue(),
    sendThreadMessage: vi.fn<T3RuntimeClient["sendThreadMessage"]>().mockResolvedValue(),
  };
  const connect = vi.fn((): Promise<T3RuntimeClient> => Promise.resolve(client));
  return { client, connect, runtime: new T3AgentRuntime(connect) };
}

describe("T3AgentRuntime (#BIT-292)", () => {
  it("launches on the requested host with the selection and returns a handle to that host", async () => {
    const { client, connect, runtime } = setup();
    const thread = {
      projectId: "project-1",
      title: "Title",
      prompt: "Prompt",
      clientRequestId: "request-1",
      workspaceStrategy: "worktree" as const,
      branch: "bitig/BIT-1",
    };

    const launched = await runtime.launch({ ...thread, hostId: HOST_ID, selection: SELECTION });

    expect(connect).toHaveBeenCalledWith(HOST_ID);
    expect(client.launchThread).toHaveBeenCalledWith({ ...thread, ...SELECTION });
    expect(launched).toMatchObject(RUN);
  });

  it("reports why a failed run stopped", async () => {
    const { runtime } = setup(readout({ thread: { status: "failed" }, stopReason: "You hit your limit" }));

    await expect(runtime.readRun(RUN)).resolves.toEqual({ state: "failed", stopText: "You hit your limit" });
  });

  it("reports a run with a pending request as waiting for approval", async () => {
    const { runtime } = setup(readout({ thread: { status: "running" }, pendingRequestIds: ["pending-1"] }));

    await expect(runtime.readRun(RUN)).resolves.toMatchObject({ state: "waiting_for_approval" });
  });

  it("refuses to switch models mid-turn without changing the run", async () => {
    const { client, runtime } = setup(readout({ thread: { status: "running", activeRunId: "run-1" } }));

    await expect(runtime.switchModel(RUN, SELECTION)).rejects.toBeInstanceOf(ModelSwitchRefusedError);
    expect(client.configureThreadModel).not.toHaveBeenCalled();
  });

  it("switches the model of a stopped run in place", async () => {
    const { client, runtime } = setup(readout({ thread: { status: "failed" } }));

    await runtime.switchModel(RUN, SELECTION);

    expect(client.configureThreadModel).toHaveBeenCalledWith(THREAD_ID, SELECTION);
  });

  it("sends a message to the run's thread with its idempotency key", async () => {
    const { client, connect, runtime } = setup();

    await runtime.send(RUN, { prompt: "Continue", clientRequestId: "request-2" });

    expect(connect).toHaveBeenCalledWith(HOST_ID);
    expect(client.sendThreadMessage).toHaveBeenCalledWith({
      threadId: THREAD_ID,
      prompt: "Continue",
      clientRequestId: "request-2",
    });
  });

  it("preserves existing checkout binding and approval scope when launching", async () => {
    const { runtime, client } = setup();
    const input = {
      projectId: "project-1",
      title: "Continue",
      prompt: "Checkpoint",
      clientRequestId: "relaunch-1",
      workspaceStrategy: "worktree" as const,
      worktreePath: "/worktrees/BIT-1",
      branch: "bitig/BIT-1",
      runtimeMode: "approval-required" as const,
    };
    await runtime.launch({ ...input, selection: SELECTION });
    expect(client.launchThread).toHaveBeenCalledWith({ ...input, ...SELECTION });
  });

  it("normalizes explicit capability refusals but preserves uncertain transport errors", async () => {
    const { runtime, client } = setup(readout({ thread: { status: "failed" } }));
    client.configureThreadModel.mockRejectedValueOnce(
      new T3McpError("tool_error", "Delegated thread", { t3Code: "capability_denied" }),
    );
    await expect(runtime.switchModel(RUN, SELECTION)).rejects.toBeInstanceOf(ModelSwitchRefusedError);
    const error = new T3McpError("connection_error", "Connection lost");
    client.configureThreadModel.mockRejectedValueOnce(error);
    await expect(runtime.switchModel(RUN, SELECTION)).rejects.toBe(error);
  });

  it("reads the latest messages across pages and preserves live git metadata", async () => {
    const gitMetadata = { branch: "bitig/BIT-1", worktreePath: "/worktrees/BIT-1", dirty: true };
    const { runtime, client } = setup(readout({ gitMetadata }));
    const messages = Array.from({ length: 8 }, (_, position) => ({
      position,
      role: "assistant" as const,
      text: `message-${String(position)}`,
      truncated: false,
    }));
    client.readThreadMessages
      .mockResolvedValueOnce({ messages: messages.slice(0, 4), recentRuns: [], nextPosition: 3, hasMore: true })
      .mockResolvedValueOnce({ messages: messages.slice(4), recentRuns: [], nextPosition: 7, hasMore: false });
    await expect(runtime.readContinuationContext(RUN)).resolves.toEqual({ gitMetadata, messages: messages.slice(2) });
    expect(client.readThreadMessages).toHaveBeenLastCalledWith(
      THREAD_ID,
      expect.objectContaining({ afterPosition: 3 }),
    );
  });

  it("refuses incomplete history when pagination cannot advance", async () => {
    const { runtime, client } = setup();
    client.readThreadMessages.mockResolvedValue({ messages: [], recentRuns: [], nextPosition: null, hasMore: true });
    await expect(runtime.readContinuationContext(RUN)).rejects.toThrow("history pagination did not finish");
  });
});
