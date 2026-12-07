import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { T3RunsLiveResponse } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { setupChildBatchesFixture } from "./helpers/child-batches-steps";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: parallel child batches", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("orchestrates parallel child batches via start_ready_children and start_t3_thread, enforces overlap/serial/cap/worktree gates, and resumes the umbrella once when all batch children end (#BIT-189)", async () => {
    const { project, umbrella, childA, childB, childC, callMcpTool } = await setupChildBatchesFixture({
      mockState,
      request,
      connectT3Host,
    });

    // 2. Refusal gate on workspaceStrategy: "root" when parentTaskId is passed
    const rootRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-2",
      parentTaskId: "BIT-1",
      workspaceStrategy: "root",
    });
    expect(rootRefusal.isError).toBe(true);
    expect(rootRefusal.text).toContain('workspaceStrategy: "worktree"');

    // 3. Call start_ready_children({ parentTaskId: "BIT-1" }) -> starts BIT-2 and BIT-4, skips BIT-3 (overlap), BIT-5/6/7 (cap)
    mockState.launchThreadIds = ["thread-child-a", "thread-child-b"];
    const batchOneRes = await callMcpTool("start_ready_children", {
      parentTaskId: "BIT-1",
    });
    expect(batchOneRes.isError, batchOneRes.text).toBeUndefined();
    const batchOne = JSON.parse(batchOneRes.text) as {
      started: { code: string; threadId: string; workspaceStrategy: string }[];
      skipped: { code: string; reason: string; blockingTaskCode?: string; overlappingPath?: string }[];
    };
    expect(batchOne.started.map((s) => ({ code: s.code, threadId: s.threadId }))).toEqual([
      { code: "BIT-2", threadId: "thread-child-a" },
      { code: "BIT-4", threadId: "thread-child-b" },
    ]);
    expect(batchOne.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "BIT-3",
          reason: "overlaps_picked",
          blockingTaskCode: "BIT-2",
          overlappingPath: "packages/core/src/**",
        }),
        expect.objectContaining({
          code: "BIT-5",
          reason: "cap_reached",
        }),
      ]),
    );

    // Verify agent_run_children has both BIT-2 and BIT-4 as running, and BIT-1 is waiting_subagent
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const childrenAfterStart = await store.listAgentRunChildren(umbrella.id);
    expect(childrenAfterStart).toEqual([
      expect.objectContaining({ parentTaskId: umbrella.id, childTaskId: childA.id, state: "running" }),
      expect.objectContaining({ parentTaskId: umbrella.id, childTaskId: childB.id, state: "running" }),
    ]);
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");

    // 4. Direct start_t3_thread refusals while BIT-2 and BIT-4 are running:
    const capRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-5",
      parentTaskId: "BIT-1",
    });
    expect(capRefusal.isError).toBe(true);
    expect(capRefusal.text).toContain("Parallel cap (2) reached");

    // Raise cap to 4 to test overlap, serial path, and no-touches refusals directly on start_t3_thread
    await request(`/api/projects/${project.id}/run-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        maxParallelChildren: 4,
        serialPaths: ["packages/storage-d1/migrations/**"],
      }),
    });

    const overlapRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-3",
      parentTaskId: "BIT-1",
    });
    expect(overlapRefusal.isError).toBe(true);
    expect(overlapRefusal.text).toContain("BIT-2");
    expect(overlapRefusal.text).toContain("packages/core/**");

    const serialRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-6",
      parentTaskId: "BIT-1",
    });
    expect(serialRefusal.isError).toBe(true);
    expect(serialRefusal.text).toContain("BIT-2");
    expect(serialRefusal.text).toContain("packages/storage-d1/migrations/**");

    const noTouchesRefusal = await callMcpTool("start_t3_thread", {
      taskId: "BIT-7",
      parentTaskId: "BIT-1",
    });
    expect(noTouchesRefusal.isError).toBe(true);
    expect(noTouchesRefusal.text).toContain("no declared touched paths");
    expect(noTouchesRefusal.text).toContain("BIT-2");

    // 5. Launch BIT-5 (disjoint apps/web/**) via start_t3_thread so 3 children (BIT-2, BIT-4, BIT-5) run in parallel!
    mockState.launchThreadIds = ["thread-child-c"];
    const startChildC = await callMcpTool("start_t3_thread", {
      taskId: "BIT-5",
      parentTaskId: "BIT-1",
    });
    expect(startChildC.isError).toBeUndefined();

    // Report git metadata on BIT-2 before completing it
    const runA = await store.getAgentRunByTaskId(childA.id);
    const reportGitRes = await callMcpTool("report_t3_git_metadata", {
      taskId: "BIT-2",
      runId: runA?.id,
      threadId: "thread-child-a",
      metadata: {
        branch: "feat/child-a",
        headSha: "1111111111111111111111111111111111111111",
        diffStat: { filesChanged: 2, insertions: 30, deletions: 4 },
      },
    });
    expect(reportGitRes.isError, reportGitRes.text).toBeUndefined();
    await callMcpTool("add_comment", {
      taskId: "BIT-2",
      author: "claude-child-a",
      body: "Completed Child A in packages/core.",
    });

    // 6. Complete BIT-2 while BIT-4 and BIT-5 are still running:
    const sendCountBeforeA = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const completeARes = await callMcpTool("complete_task", { id: "BIT-2" });
    expect(completeARes.isError).toBeUndefined();
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length).toBe(sendCountBeforeA);

    const umbrellaAfterA = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaAfterA?.state).toBe("waiting_subagent");
    expect(umbrellaAfterA?.waitingForTaskId).toBe(childB.id);

    // 7. Child B (BIT-4) sets needsHuman via MCP update_task while BIT-5 is still running:
    const needsHumanBRes = await callMcpTool("update_task", {
      id: "BIT-4",
      needsHuman: "Need approval for new MCP parameter name",
    });
    expect(needsHumanBRes.isError).toBeUndefined();
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length).toBe(sendCountBeforeA);

    const umbrellaAfterB = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaAfterB?.state).toBe("waiting_subagent");
    expect(umbrellaAfterB?.waitingForTaskId).toBe(childC.id);

    // 8. Child C (BIT-5) fails on T3: now ALL 3 children in the batch have ended (done, needs_human, failed).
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
        threadId: "thread-child-c",
        projectId: "t3-proj-bitig",
        status: "failed",
        pendingRequestCount: 0,
        activeRunId: null,
        settled: false,
      },
    ];
    const runsAfterBatch = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    const umbrellaAfterBatch = runsAfterBatch.runs.find((r) => r.taskId === umbrella.id);
    expect(umbrellaAfterBatch?.state).toBe("working");
    expect(umbrellaAfterBatch?.waitingForTaskId).toBeUndefined();

    const sendCallsAfterBatch = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCallsAfterBatch.length).toBe(sendCountBeforeA + 1);
    const batchMessage = String(sendCallsAfterBatch.at(-1)?.arguments.message);
    expect(batchMessage).toContain(
      "All 3 child tasks in the batch you started from BIT-1 have ended: BIT-2 (done), BIT-4 (needs_human), BIT-5 (failed).",
    );
    expect(batchMessage).toContain("### #BIT-2: Child A (core) (done)");
    expect(batchMessage).toContain("- Branch: `feat/child-a`");
    expect(batchMessage).toContain("- Head commit: `1111111111111111111111111111111111111111`");
    expect(batchMessage).toContain("- Diff stat: 2 files changed (+30 / -4)");
    expect(batchMessage).toContain("Completed Child A in packages/core.");
    expect(batchMessage).toContain("### #BIT-4: Child B (mcp-tools) (needs_human)");
    expect(batchMessage).toContain("- Needs human: Need approval for new MCP parameter name");
    expect(batchMessage).toContain("### #BIT-5: Child C (web) (failed)");

    // Verify agent_run_children records all 3 children's terminal states and BIT-2's git metadata
    const finalChildren = await store.listAgentRunChildren(umbrella.id);
    expect(finalChildren).toEqual([
      expect.objectContaining({
        childTaskId: childA.id,
        state: "done",
        branch: "feat/child-a",
        headSha: "1111111111111111111111111111111111111111",
      }),
      expect.objectContaining({
        childTaskId: childB.id,
        state: "needs_human",
      }),
      expect.objectContaining({
        childTaskId: childC.id,
        state: "failed",
      }),
    ]);
  });
});
