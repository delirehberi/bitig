import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { UmbrellaChildrenStatusResponse } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";
import {
  completeChildWithReport,
  recordMergeAndUpdateUmbrella,
  setupFourChildrenFixture,
} from "./helpers/umbrella-four-children-steps";

describe("umbrella with four children (#BIT-151)", () => {
  let hostAState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost, multiMcpCall } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("runs an umbrella with four children (two independent, one overlapping, one dependent) in parallel on different levels, resumes once with both results, records merges, then runs the rest one at a time (#BIT-192)", async () => {
    const { umbrella, umbRun, child1, child2, child3, child4 } = await setupFourChildrenFixture(hostAState, {
      multiRequest,
      authorizeHost,
      multiMcpCall,
    });

    // 2. Batch 1: start_ready_children launches E2E-2 (cheap) and E2E-3 (strong) in parallel,
    // skipping E2E-4 (overlaps_picked with E2E-2) and E2E-5 (blocked by E2E-4)
    hostAState.toolCalls.length = 0;
    hostAState.launchThreadIds = ["thread-e2e-2", "thread-e2e-3"];
    const batch1Res = await multiMcpCall("start_ready_children", { parentTaskId: "E2E-1" });
    expect(batch1Res.isError).toBeFalsy();
    const batch1Body = JSON.parse(batch1Res.text) as {
      started: { code: string; threadId: string; level: string; model: string }[];
      skipped: { code: string; reason: string; blockingTaskCode?: string }[];
    };
    expect(batch1Body.started).toEqual([
      expect.objectContaining({
        code: "E2E-2",
        threadId: "thread-e2e-2",
        level: "cheap",
        model: "gpt-6-sol",
      }),
      expect.objectContaining({
        code: "E2E-3",
        threadId: "thread-e2e-3",
        level: "strong",
        model: "claude-opus-4-7",
      }),
    ]);
    expect(batch1Body.skipped).toEqual([
      expect.objectContaining({
        code: "E2E-4",
        reason: "overlaps_picked",
        blockingTaskCode: "E2E-2",
      }),
      expect.objectContaining({
        code: "E2E-5",
        reason: "blocked",
        blockingTaskCode: "E2E-4",
      }),
    ]);

    // Verify the two T3 launches used their respective models, effort options, and baseRef = umbrella integration branch
    const batch1Launches = hostAState.toolCalls.filter((c) => c.name === "t3_thread_launch");
    expect(batch1Launches).toHaveLength(2);
    expect(batch1Launches[0]).toMatchObject({
      arguments: {
        clientRequestId: "E2E-2",
        workspaceStrategy: { type: "worktree", baseRef: "bitig/E2E-1" },
        modelSelection: {
          instanceId: "prov-codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      },
    });
    expect(batch1Launches[1]).toMatchObject({
      arguments: {
        clientRequestId: "E2E-3",
        workspaceStrategy: { type: "worktree", baseRef: "bitig/E2E-1" },
        modelSelection: {
          instanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      },
    });

    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    expect(await store.getAgentRunByTaskId(umbrella.id)).toMatchObject({ state: "waiting_subagent" });

    // 3. E2E-2 finishes first: umbrella stays in waiting_subagent without any t3_thread_send yet.
    await completeChildWithReport(multiMcpCall, {
      taskId: child1.id,
      code: "E2E-2",
      threadId: "thread-e2e-2",
      branch: "bitig/E2E-2",
      headSha: "2000000000000000000000000000000000000002",
      changedPaths: ["packages/core/src/helpers.ts"],
      diffStat: { filesChanged: 1, insertions: 25, deletions: 0 },
      commentBody: "Added core schema helpers.",
      author: "codex",
    });
    expect(await store.getAgentRunByTaskId(umbrella.id)).toMatchObject({ state: "waiting_subagent" });
    expect(hostAState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(0);

    // 4. E2E-3 finishes second: umbrella resumes ONCE with a single batch message containing both E2E-2 and E2E-3 in order.
    await completeChildWithReport(multiMcpCall, {
      taskId: child2.id,
      code: "E2E-3",
      threadId: "thread-e2e-3",
      branch: "bitig/E2E-3",
      headSha: "3000000000000000000000000000000000000003",
      changedPaths: ["apps/web/src/Card.tsx"],
      diffStat: { filesChanged: 1, insertions: 60, deletions: 4 },
      commentBody: "Built dashboard orchestration card.",
      author: "claude",
    });

    expect(await store.getAgentRunByTaskId(umbrella.id)).toMatchObject({ state: "working" });
    const sendCallsAfterBatch1 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCallsAfterBatch1).toHaveLength(1);
    const batch1ResumePrompt = String(sendCallsAfterBatch1[0]?.arguments.message);
    expect(batch1ResumePrompt).toContain(
      "All 2 child tasks in the batch you started from E2E-1 have ended: E2E-2 (done), E2E-3 (done).",
    );
    expect(batch1ResumePrompt.indexOf("E2E-2")).toBeLessThan(batch1ResumePrompt.indexOf("E2E-3"));
    expect(batch1ResumePrompt).toContain("bitig/E2E-2");
    expect(batch1ResumePrompt).toContain("bitig/E2E-3");
    expect(batch1ResumePrompt).toContain("Added core schema helpers.");
    expect(batch1ResumePrompt).toContain("Built dashboard orchestration card.");

    // 5. Umbrella records merges for E2E-2 and E2E-3 and updates its clean git metadata
    await recordMergeAndUpdateUmbrella(multiMcpCall, {
      merges: [
        { childTaskId: "E2E-2", mergedSha: "1000000000000000000000000000000000000012" },
        { childTaskId: "E2E-3", mergedSha: "1000000000000000000000000000000000000023" },
      ],
      umbRunId: umbRun.id,
      newUmbrellaHeadSha: "1000000000000000000000000000000000000023",
    });

    const afterMerge1Status = await (
      await multiRequest(`/api/tasks/${umbrella.id}/children`)
    ).json<UmbrellaChildrenStatusResponse>();
    expect(afterMerge1Status.progress).toEqual({
      total: 4,
      running: 0,
      merged: 2,
      done: 2,
      needsHuman: 0,
      blocked: 1,
      pendingApproval: 0,
      inProgress: 0,
    });

    // 6. Batch 2: start_ready_children starts E2E-4 alone while E2E-5 is still blocked by E2E-4
    hostAState.launchThreadIds = ["thread-e2e-4"];
    const batch2Res = await multiMcpCall("start_ready_children", { parentTaskId: "E2E-1" });
    expect(batch2Res.isError).toBeFalsy();
    const batch2Body = JSON.parse(batch2Res.text) as {
      started: { code: string; threadId: string; level: string; model: string }[];
      skipped: { code: string; reason: string; blockingTaskCode?: string }[];
    };
    expect(batch2Body.started).toEqual([
      expect.objectContaining({
        code: "E2E-4",
        threadId: "thread-e2e-4",
        level: "standard",
        model: "claude-opus-4-7",
      }),
    ]);
    expect(batch2Body.skipped).toEqual([
      expect.objectContaining({ code: "E2E-5", reason: "blocked", blockingTaskCode: "E2E-4" }),
    ]);

    await completeChildWithReport(multiMcpCall, {
      taskId: child3.id,
      code: "E2E-4",
      threadId: "thread-e2e-4",
      branch: "bitig/E2E-4",
      headSha: "4000000000000000000000000000000000000004",
      changedPaths: ["packages/core/src/contract.ts"],
      diffStat: { filesChanged: 1, insertions: 30, deletions: 2 },
      commentBody: "Updated core storage contract.",
      author: "claude",
    });

    const sendCallsAfterBatch2 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCallsAfterBatch2).toHaveLength(2);
    const batch2ResumePrompt = String(sendCallsAfterBatch2[1]?.arguments.message);
    expect(batch2ResumePrompt).toContain("Child task E2E-4 that you started from E2E-1 is done.");
    expect(batch2ResumePrompt).toContain("bitig/E2E-4");
    expect(batch2ResumePrompt).not.toContain("bitig/E2E-2");

    await recordMergeAndUpdateUmbrella(multiMcpCall, {
      merges: [{ childTaskId: "E2E-4", mergedSha: "1000000000000000000000000000000000000034" }],
      umbRunId: umbRun.id,
      newUmbrellaHeadSha: "1000000000000000000000000000000000000034",
    });

    // 7. Batch 3: start_ready_children starts E2E-5 (now unblocked by E2E-4), completes it, resumes umbrella, and records merge
    hostAState.launchThreadIds = ["thread-e2e-5"];
    const batch3Res = await multiMcpCall("start_ready_children", { parentTaskId: "E2E-1" });
    expect(batch3Res.isError).toBeFalsy();
    const batch3Body = JSON.parse(batch3Res.text) as {
      started: { code: string; threadId: string; level: string; model: string }[];
      skipped: unknown[];
    };
    expect(batch3Body.started).toEqual([
      expect.objectContaining({
        code: "E2E-5",
        threadId: "thread-e2e-5",
        level: "cheap",
        model: "gpt-6-sol",
      }),
    ]);
    expect(batch3Body.skipped).toEqual([]);

    await completeChildWithReport(multiMcpCall, {
      taskId: child4.id,
      code: "E2E-5",
      threadId: "thread-e2e-5",
      branch: "bitig/E2E-5",
      headSha: "5000000000000000000000000000000000000005",
      changedPaths: ["apps/worker/src/index.ts"],
      diffStat: { filesChanged: 1, insertions: 18, deletions: 1 },
      commentBody: "Wired worker routes.",
      author: "codex",
    });

    const sendCallsAfterBatch3 = hostAState.toolCalls.filter((c) => c.name === "t3_thread_send");
    expect(sendCallsAfterBatch3).toHaveLength(3);
    const batch3ResumePrompt = String(sendCallsAfterBatch3[2]?.arguments.message);
    expect(batch3ResumePrompt).toContain("Child task E2E-5 that you started from E2E-1 is done.");
    expect(batch3ResumePrompt).toContain("bitig/E2E-5");
    expect(batch3ResumePrompt).not.toContain("bitig/E2E-4");

    await recordMergeAndUpdateUmbrella(multiMcpCall, {
      merges: [{ childTaskId: "E2E-5", mergedSha: "1000000000000000000000000000000000000045" }],
    });

    const finalChildrenStatus = await (
      await multiRequest(`/api/tasks/${umbrella.id}/children`)
    ).json<UmbrellaChildrenStatusResponse>();
    expect(finalChildrenStatus.progress).toEqual({
      total: 4,
      running: 0,
      merged: 4,
      done: 4,
      needsHuman: 0,
      blocked: 0,
      pendingApproval: 0,
      inProgress: 0,
    });
    expect(finalChildrenStatus.children.every((c) => c.merged && c.childState === "done")).toBe(true);
  }, 30_000);
});
