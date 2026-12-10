import type { AgentRun, Project, T3RunsLiveResponse, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { TEST_MCP_AUTH_HEADER } from "../constants";
import { BASE_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: umbrella child sessions", () => {
  let context: T3TestContext;
  let mockState: MockT3ServerState;
  let app: T3TestContext["app"];
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    context = await createT3TestContext();
    ({ mockState, app, request, connectT3Host } = context);
  });

  it("orchestrates child T3 sessions from an umbrella task with waiting_subagent state and completion/failure handback (#BIT-141)", async () => {
    await connectT3Host();
    const cookie = await context.signIn();
    request = (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Cookie", cookie);
      headers.delete("Authorization");
      return context.request(path, { ...init, headers });
    };
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function callMcpTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ isError?: boolean; text: string }> {
      const res = await app.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: TEST_MCP_AUTH_HEADER,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
      const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
        result?: { isError?: boolean; content?: { text?: string }[] };
      };
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella roadmap" }),
      })
    ).json<Task>();
    const childOne = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child step one",
          parentId: umbrella.id,
          checklist: [{ text: "Write handler", done: true }],
        }),
      })
    ).json<Task>();
    const childTwo = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child step two",
          parentId: umbrella.id,
          dependsOn: [childOne.id],
        }),
      })
    ).json<Task>();

    // 1. Start the umbrella task in T3 (BIT-1).
    mockState.launchThreadId = "thread-umbrella";
    const startUmbrellaRes = await request(`/api/tasks/${umbrella.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceStrategy: "worktree" }),
    });
    expect(startUmbrellaRes.status).toBe(201);
    const startedUmbrella = await startUmbrellaRes.json<{ run: AgentRun }>();
    await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-1",
      runId: startedUmbrella.run.id,
      threadId: "thread-umbrella",
      metadata: {
        branch: "bitig/BIT-1",
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/bit-1",
        dirty: false,
      },
    });

    // 2. Starting BIT-2 via MCP start_t3_thread({ taskId: "BIT-2", parentTaskId: "BIT-1" }) launches BIT-2
    //    and transitions BIT-1's run to waiting_subagent.
    mockState.launchThreadId = "thread-child-1";
    const startChildOne = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
    });
    expect(startChildOne.isError).toBeUndefined();
    const launchedChildOne = JSON.parse(startChildOne.text) as { run: AgentRun; task: Task & { code: string } };
    expect(launchedChildOne.task.code).toBe("BIT-2");
    expect(launchedChildOne.task.status).toBe("in_progress");
    expect(launchedChildOne.run.threadId).toBe("thread-child-1");
    expect(launchedChildOne.run.parentTaskId).toBe(umbrella.id);

    // Starting another child while BIT-1 already waits on BIT-2 is refused.
    const concurrentAttempt = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(concurrentAttempt.isError).toBe(true);

    // 3. Even when BIT-1's T3 thread is idle ("completed"), live status reconciliation keeps BIT-1
    //    in waiting_subagent while BIT-2 is in_progress with an active run.
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.threadList = [
      {
        threadId: "thread-umbrella",
        projectId: "t3-proj-bitig",
        status: "completed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-child-1",
        projectId: "t3-proj-bitig",
        status: "running",
        pendingRequestCount: 0,
        activeRunId: "run-child-1",
        settled: false,
      },
    ];

    const getLastSendArgs = (): Record<string, unknown> => {
      const found = mockState.toolCalls.findLast((c) => c.name === "t3_thread_send");
      if (!found) throw new Error("expected t3_thread_send call");
      return found.arguments;
    };

    const umbrellaLiveDuringWait = await (
      await request(`/api/tasks/${umbrella.id}/t3-run`)
    ).json<T3TaskRunLiveResponse>();
    expect(umbrellaLiveDuringWait.run).toMatchObject({ state: "waiting_subagent", waitingForTaskId: childOne.id });

    const liveRunsDuringWait = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(liveRunsDuringWait.runs.find((r) => r.taskId === umbrella.id)).toMatchObject({
      state: "waiting_subagent",
      waitingForTaskId: childOne.id,
    });
    expect(liveRunsDuringWait.activeSessions?.find((s) => s.taskId === umbrella.id)).toMatchObject({
      state: "waiting_subagent",
      waitingForTaskId: childOne.id,
    });

    // 4. Child agent saves a checkpoint, posts a final comment, and completes BIT-2 via MCP complete_task.
    await callMcpTool("save_checkpoint", {
      taskId: "BIT-2",
      stepIndex: 0,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "Implemented child step one handler and tests.",
        modifiedArtifacts: ["src/step-one.ts"],
        decisionsMade: ["Used atomic D1 update"],
        nextStepInstructions: "Done.",
      },
    });
    await callMcpTool("add_comment", {
      taskId: "BIT-2",
      author: "claude-child",
      body: "Child step one verified and ready.",
    });

    const completedOne = await callMcpTool("complete_task", { id: "BIT-2" });
    expect(completedOne.isError).toBeUndefined();

    // Handback sent continuation prompt to BIT-1's thread, posted summary comment on BIT-1,
    // and moved BIT-1's run back to working with waitingForTaskId cleared.
    const sendArgsOne = getLastSendArgs();
    expect(sendArgsOne).toMatchObject({ threadId: "thread-umbrella", mode: "auto" });
    expect(String(sendArgsOne.message)).toContain("Child task BIT-2 that you started from BIT-1 is done.");
    expect(String(sendArgsOne.message)).toContain("Implemented child step one handler and tests.");
    expect(String(sendArgsOne.message)).toContain("Child step one verified and ready.");

    const umbrellaCommentsAfterOne = await (
      await request(`/api/tasks/${umbrella.id}/comments`)
    ).json<{ body: string; author?: string; authorType?: string }[]>();
    expect(umbrellaCommentsAfterOne.some((c) => c.body.includes("Started child task #BIT-2"))).toBe(true);
    expect(
      umbrellaCommentsAfterOne.some(
        (c) =>
          c.body.includes("Child task #BIT-2") &&
          c.body.includes("Implemented child step one handler and tests.") &&
          c.body.includes("Child step one verified and ready."),
      ),
    ).toBe(true);
    expect(umbrellaCommentsAfterOne).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          author: "bitig",
          authorType: "agent",
        }),
      ]),
    );

    const umbrellaRowAfterOne = await env.DB.prepare(
      "SELECT state, waiting_for_task_id FROM agent_runs WHERE task_id = ?",
    )
      .bind(umbrella.id)
      .first<{ state: string; waiting_for_task_id: string | null }>();
    expect(umbrellaRowAfterOne).toEqual({ state: "working", waiting_for_task_id: null });

    // 5. Umbrella session now delegates BIT-3 (unblocked since BIT-2 is done).
    mockState.launchThreadId = "thread-child-2";
    const startChildTwo = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(startChildTwo.isError).toBeUndefined();

    // Simulate childTwo's T3 thread failing before BIT-3 is completed: live reconciliation notifies BIT-1.
    mockState.threadList = [
      {
        threadId: "thread-umbrella",
        projectId: "t3-proj-bitig",
        status: "completed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-child-2",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];
    const runsAfterChildFailure = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runsAfterChildFailure.runs.find((r) => r.taskId === childTwo.id)).toMatchObject({ state: "failed" });
    const umbrellaAfterChildFailure = runsAfterChildFailure.runs.find((r) => r.taskId === umbrella.id);
    expect(umbrellaAfterChildFailure).toMatchObject({ state: "working" });
    expect(umbrellaAfterChildFailure?.waitingForTaskId).toBeUndefined();

    const sendArgsFailure = getLastSendArgs();
    expect(sendArgsFailure).toMatchObject({ threadId: "thread-umbrella" });
    expect(String(sendArgsFailure.message)).toContain(
      "The T3 session of child task #BIT-3 failed before the task was done.",
    );
    const failureComments = await (
      await request(`/api/tasks/${umbrella.id}/comments`)
    ).json<{ body: string; author?: string; authorType?: string }[]>();
    const failureComment = failureComments.find((c) => c.body.includes("session of child task #BIT-3 failed"));
    expect(failureComment).toMatchObject({ author: "bitig", authorType: "agent" });
  });
});
