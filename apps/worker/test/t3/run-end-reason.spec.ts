import type { AgentRun, T3RunsLiveResponse, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";

const THREAD_ID = "thread-abc-123";
const USAGE_LIMIT_NOTICE = "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours";
const AUTH_ERROR = "Invalid API key · Please run /login";

describe("run end reasons (#BIT-459)", () => {
  let ctx: T3TestContext;
  let store: T3D1Store;
  let umbrella: Task;

  async function createTask(input: Record<string, unknown>): Promise<Task> {
    const response = await ctx.request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(201);
    return response.json<Task>();
  }

  beforeEach(async () => {
    ctx = await createT3TestContext();
    store = new T3D1Store(env.DB);
    await ctx.connectT3Host();
    const project = await ctx.createMappedBitigProject();
    umbrella = await createTask({ projectId: project.id, title: "Queue umbrella" });
    const launched = await ctx.request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(launched.status).toBe(201);
  });

  /** The thread list calls the thread completed, with every live field Bitig trusts the list for. */
  function endThread(lastItem: Record<string, unknown>, updatedAt = "2026-12-11T12:00:00.000Z"): void {
    ctx.mockState.recentRunStatus = "completed";
    ctx.mockState.threadItems = [
      { position: 0, type: "user_message", text: "Start the children" },
      { position: 1, type: "command_execution", text: "git status" },
      { position: 2, ...lastItem },
    ];
    ctx.mockState.threadList = [
      {
        threadId: THREAD_ID,
        projectId: "t3-proj-bitig",
        title: "Queue umbrella",
        status: "completed",
        activeRunId: null,
        pendingRequestCount: 0,
        pendingBackgroundTasks: [],
        updatedAt,
      },
    ];
  }

  async function pollRuns(): Promise<AgentRun | undefined> {
    const response = await ctx.request("/api/t3/runs");
    expect(response.status).toBe(200);
    return (await response.json<T3RunsLiveResponse>()).runs.find((run) => run.taskId === umbrella.id);
  }

  const readTask = async (): Promise<Task> => (await ctx.request(`/api/tasks/${umbrella.id}`)).json<Task>();
  const threadReads = () => ctx.mockState.toolCalls.filter((call) => call.name === "t3_thread_read").length;

  it("fails a run the thread list calls completed when it ended on a provider error", async () => {
    endThread({ type: "assistant_message", text: AUTH_ERROR });

    const run = await pollRuns();

    expect(run).toMatchObject({ state: "failed", endReason: { category: "auth", text: AUTH_ERROR } });
    expect(await store.getAgentRunByTaskId(umbrella.id)).toMatchObject({ endReason: run?.endReason });
  });

  it("does not leave a usage-limited run as finished", async () => {
    endThread({ type: "assistant_message", text: USAGE_LIMIT_NOTICE });

    const run = await pollRuns();

    expect(run?.state).not.toBe("finished");
    expect(run?.endReason).toMatchObject({ category: "quota", text: USAGE_LIMIT_NOTICE });
  });

  it("keeps the failure, without reading the thread again, while the list still says completed", async () => {
    endThread({ type: "error", text: "context_length_exceeded" });
    const first = await pollRuns();
    const reads = threadReads();

    const second = await pollRuns();

    expect(second).toEqual(first);
    expect(second).toMatchObject({ state: "failed", endReason: { category: "context_length" } });
    expect(threadReads()).toBe(reads);
  });

  it("stores the last message of a run that finished normally as its end reason", async () => {
    endThread({ type: "assistant_message", text: "All done, the 429 retry works." });

    expect(await pollRuns()).toMatchObject({
      state: "finished",
      endReason: { category: "other", text: "All done, the 429 retry works." },
    });
  });

  it("clears the end reason once the thread works again", async () => {
    endThread({ type: "assistant_message", text: AUTH_ERROR });
    await pollRuns();
    ctx.mockState.recentRunStatus = "running";
    ctx.mockState.threadList = ctx.mockState.threadList.map((thread) => ({
      ...thread,
      status: "running",
      activeRunId: "run-2",
    }));

    const run = await pollRuns();

    expect(run?.state).toBe("working");
    expect(run?.endReason).toBeUndefined();
  });

  it("asks for a person when an umbrella fails while children still wait", async () => {
    await createTask({ projectId: umbrella.projectId, title: "Waiting child", parentId: umbrella.id });
    endThread({ type: "assistant_message", text: AUTH_ERROR });

    await pollRuns();

    const { needsHuman } = await readTask();
    expect(needsHuman).toContain("failed with waiting children");
    expect(needsHuman).toContain(AUTH_ERROR);
  });

  it("does not ask for a person when a failed run has no waiting children", async () => {
    endThread({ type: "assistant_message", text: AUTH_ERROR });

    await pollRuns();

    expect((await readTask()).needsHuman).toBeUndefined();
  });
});
