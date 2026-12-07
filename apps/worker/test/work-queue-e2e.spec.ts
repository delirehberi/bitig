import { beforeEach, describe, expect, it } from "vitest";
import {
  required,
  runFor,
  reportGit,
  mergeChild,
  createTwoLaneBacklog,
  EXPECTED_LANES,
  setUp,
  request,
  postJson,
  callMcp,
  getTask,
  getQueues,
  host,
  STANDARD_SELECTION,
  STRONG_SELECTION,
  type PlanResponse,
  type ConfirmResponse,
  type QueueEntryResponse,
  type StartReadyChildrenResult,
} from "./helpers/work-queue-e2e";

describe("Work queue end-to-end: prompt to lane pull requests (#BIT-207)", () => {
  beforeEach(setUp);

  it("drives a two-project prompt through preview approval, a 3-task umbrella lane with merge-gated dependency wait, an isolated failure in the single-task lane, and lane PRs", async () => {
    const { bitProject, bit1, bit2, bit3, wor1 } = await createTwoLaneBacklog();

    // 1. Plan the free-text dashboard prompt spanning BIT and WOR.
    const prompt = "Start bit-1 to bit-3 and #wor-01";
    const planRes = await postJson("/api/work-queue/plan", { prompt });
    expect(planRes.status).toBe(200);
    const plan = await planRes.json<PlanResponse>();
    expect(plan.parse.items.map((item) => item.code)).toEqual(["BIT-1", "BIT-2", "BIT-3", "WOR-1"]);
    expect(
      plan.rows.map((row) => ({ code: row.code, classification: row.classification, queueable: row.queueable })),
    ).toEqual([
      { code: "BIT-1", classification: "ready", queueable: true },
      { code: "BIT-2", classification: "ready", queueable: true },
      { code: "BIT-3", classification: "needs_approval", queueable: false },
      { code: "WOR-1", classification: "ready", queueable: true },
    ]);
    expect(plan.lanes).toEqual(EXPECTED_LANES);

    // 2. Confirm the queue, approving BIT-3 inline from the preview.
    //    The post-response dispatch hook immediately launches the BIT queue umbrella (BIT-4) and WOR-1 side by side.
    const confirmRes = await postJson("/api/work-queue", {
      prompt,
      items: ["BIT-1", "BIT-2", "BIT-3", "WOR-1"],
      approvals: ["BIT-3"],
      overrides: [],
    });
    expect(confirmRes.status).toBe(201);
    const confirmed = await confirmRes.json<ConfirmResponse>();
    expect(confirmed.approved).toEqual(["BIT-3"]);
    expect(confirmed.umbrellas).toHaveLength(1);
    const bitUmbrella = required(confirmed.umbrellas[0], "bitUmbrella");
    expect(bitUmbrella).toMatchObject({
      projectId: bitProject.id,
      code: "BIT-4",
      title: "Queue: BIT-1..BIT-3",
      children: ["BIT-1", "BIT-2", "BIT-3"],
    });

    // Verify explicit `parentId` on BIT-1..3 and no umbrella on single-task WOR-1.
    expect((await getTask(bit3.id)).pendingApproval).toBeUndefined();
    expect((await getTask(bit1.id)).parentId).toBe(bitUmbrella.taskId);
    expect((await getTask(bit2.id)).parentId).toBe(bitUmbrella.taskId);
    expect((await getTask(bit3.id)).parentId).toBe(bitUmbrella.taskId);
    expect((await getTask(wor1.id)).parentId).toBeUndefined();

    // Dispatcher launched exactly 2 T3 threads: BIT-4 (the queue umbrella) and WOR-1 (the single-task lane).
    expect(host.launches).toHaveLength(2);
    const umbrellaLaunch = required(
      host.launches.find((launch) => launch.projectId === "t3-bit"),
      "umbrellaLaunch",
    );
    const worFirstLaunch = required(
      host.launches.find((launch) => launch.projectId === "t3-wor"),
      "worFirstLaunch",
    );
    expect(umbrellaLaunch.launchArgs.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "HEAD",
      branch: "bitig/BIT-4",
    });
    expect(worFirstLaunch.launchArgs.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "HEAD",
      branch: "bitig/WOR-1",
    });
    expect(worFirstLaunch.launchArgs.modelSelection).toMatchObject({
      instanceId: STANDARD_SELECTION.providerInstanceId,
      model: STANDARD_SELECTION.model,
    });

    // 3. Fail WOR-1 on the stubbed T3 host and reconcile live runs (`GET /api/t3/runs`).
    //    WOR-1 becomes `failed`, while the BIT umbrella lane continues uninterrupted and the queue stays `active`.
    host.failThread(worFirstLaunch.threadId);
    const liveAfterWorFailure = await request("/api/t3/runs");
    expect(liveAfterWorFailure.status).toBe(200);

    const queueAfterWorFailure = required((await getQueues())[0], "queueAfterWorFailure");
    expect(queueAfterWorFailure.state).toBe("active");
    const worFailedEntry = required(
      queueAfterWorFailure.entries.find((entry) => entry.taskCode === "WOR-1"),
      "worFailedEntry",
    );
    expect(worFailedEntry.state).toBe("failed");
    expect((await runFor(bitUmbrella.taskId)).state).toBe("working");

    // 4. Advance the BIT umbrella lane: report clean umbrella metadata, then start Wave 1 (`start_ready_children`).
    const umbrellaRun = await runFor(bitUmbrella.taskId);
    const reportUmbrellaInit = await reportGit({
      taskId: "BIT-4",
      runId: umbrellaRun.id,
      threadId: umbrellaLaunch.threadId,
      shaDigit: "1",
    });
    expect(reportUmbrellaInit.isError).toBeUndefined();

    const wave1Res = await callMcp("start_ready_children", { parentTaskId: "BIT-4" });
    expect(wave1Res.isError, wave1Res.text).toBeUndefined();
    const wave1 = JSON.parse(wave1Res.text) as StartReadyChildrenResult;
    expect(wave1.started.map((child) => child.code)).toEqual(["BIT-1", "BIT-2"]);
    expect(wave1.skipped).toEqual([
      expect.objectContaining({
        code: "BIT-3",
        reason: "blocked",
        blockingTaskCode: "BIT-1",
      }),
    ]);

    // Verify child worktrees branched from `bitig/BIT-4` (`startFromOrigin: false`).
    const bit1Launch = required(
      host.launches.find((launch) => launch.threadId === required(wave1.started[0], "first child").threadId),
      "bit1Launch",
    );
    const bit2Launch = required(
      host.launches.find((launch) => launch.threadId === required(wave1.started[1], "second child").threadId),
      "bit2Launch",
    );
    expect(bit1Launch.launchArgs.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "bitig/BIT-4",
      branch: "bitig/BIT-1",
      startFromOrigin: false,
    });
    expect(bit2Launch.launchArgs.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "bitig/BIT-4",
      branch: "bitig/BIT-2",
      startFromOrigin: false,
    });

    // 5. Complete BIT-1 and BIT-2 on their child branches (without opening child PRs).
    const bit1Run = await runFor(bit1.id);
    const bit2Run = await runFor(bit2.id);

    await reportGit({
      taskId: "BIT-1",
      runId: bit1Run.id,
      threadId: bit1Launch.threadId,
      shaDigit: "2",
      extra: {
        changedPaths: ["packages/core/src/work-queue.ts"],
        diffStat: { filesChanged: 1, insertions: 40, deletions: 0 },
      },
    });
    const sendsBeforeWave1Done = host.sends.length;
    expect((await callMcp("complete_task", { id: "BIT-1" })).isError).toBeUndefined();
    host.finishThread(bit1Launch.threadId);
    // BIT-2 is still running, so BIT-4 has not been resumed yet.
    expect(host.sends).toHaveLength(sendsBeforeWave1Done);

    await reportGit({
      taskId: "BIT-2",
      runId: bit2Run.id,
      threadId: bit2Launch.threadId,
      shaDigit: "3",
      extra: {
        changedPaths: ["packages/mcp-tools/src/register.ts"],
        diffStat: { filesChanged: 1, insertions: 25, deletions: 2 },
      },
    });
    expect((await callMcp("complete_task", { id: "BIT-2" })).isError).toBeUndefined();
    host.finishThread(bit2Launch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);

    // Consolidated batch resume sent once to BIT-4's thread when both Wave 1 children ended.
    expect(host.sends).toHaveLength(sendsBeforeWave1Done + 1);
    expect(required(host.sends.at(-1), "a batch resume").threadId).toBe(umbrellaLaunch.threadId);

    // Dependency merge gate: BIT-1 is `done`, but NOT yet merged via `report_child_merge`,
    // so BIT-1's queue item stays `running` ("Waiting for umbrella merge") and BIT-3 is STILL blocked!
    const queueBeforeMerge = required((await getQueues())[0], "queueBeforeMerge");
    expect(queueBeforeMerge.entries.find((e) => e.taskCode === "BIT-1")).toMatchObject({
      state: "running",
      waitingReason: "Waiting for umbrella merge",
    });
    const prematureWave2Res = await callMcp("start_ready_children", { parentTaskId: "BIT-4" });
    expect(prematureWave2Res.isError).toBeUndefined();
    const prematureWave2 = JSON.parse(prematureWave2Res.text) as StartReadyChildrenResult;
    expect(prematureWave2.started).toEqual([]);
    expect(prematureWave2.skipped).toEqual([
      expect.objectContaining({
        taskId: bit3.id,
        reason: "blocked",
        detail: expect.stringContaining("merged") as string,
      }),
    ]);

    // 6. Umbrella merges BIT-1 and BIT-2 in task order (`report_child_merge`) and updates clean integration headSha.
    expect((await mergeChild("BIT-1", "4")).isError).toBeUndefined();
    expect((await mergeChild("BIT-2", "5")).isError).toBeUndefined();
    await reportGit({ taskId: "BIT-4", runId: umbrellaRun.id, threadId: umbrellaLaunch.threadId, shaDigit: "5" });
    expect((await request("/api/t3/runs")).status).toBe(200);

    const queueAfterWave1Merge = required((await getQueues())[0], "queueAfterWave1Merge");
    expect(
      queueAfterWave1Merge.entries.filter((e) => e.taskCode === "BIT-1" || e.taskCode === "BIT-2").map((e) => e.state),
    ).toEqual(["merged", "merged"]);

    // 7. Now BIT-3 unblocks and launches in Wave 2 on `bitig/BIT-3` branched from updated `bitig/BIT-4`.
    const wave2Res = await callMcp("start_ready_children", { parentTaskId: "BIT-4" });
    expect(wave2Res.isError, wave2Res.text).toBeUndefined();
    const wave2 = JSON.parse(wave2Res.text) as StartReadyChildrenResult;
    expect(wave2.started.map((child) => child.code)).toEqual(["BIT-3"]);

    const bit3Launch = required(
      host.launches.find((launch) => launch.threadId === required(wave2.started[0], "wave 2 child").threadId),
      "bit3Launch",
    );
    const bit3Run = await runFor(bit3.id);

    await reportGit({
      taskId: "BIT-3",
      runId: bit3Run.id,
      threadId: bit3Launch.threadId,
      shaDigit: "6",
      extra: {
        changedPaths: ["apps/web/src/components/dashboard/WorkQueuePanel.tsx"],
        diffStat: { filesChanged: 1, insertions: 55, deletions: 3 },
      },
    });
    expect((await callMcp("complete_task", { id: "BIT-3" })).isError).toBeUndefined();
    host.finishThread(bit3Launch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);

    expect((await mergeChild("BIT-3", "7")).isError).toBeUndefined();

    // 8. BIT-4 opens ONE pull request for the entire BIT lane and completes BIT-4.
    const bitLanePrUrl = "https://github.com/acme/bitig/pull/42";
    expect(
      (
        await reportGit({
          taskId: "BIT-4",
          runId: umbrellaRun.id,
          threadId: umbrellaLaunch.threadId,
          shaDigit: "7",
          extra: { pullRequestUrls: [bitLanePrUrl] },
        })
      ).isError,
    ).toBeUndefined();
    expect((await callMcp("complete_task", { id: "BIT-4" })).isError).toBeUndefined();
    host.finishThread(umbrellaLaunch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);

    // All 3 BIT queue items are now `done`, BIT-4 holds the single lane PR, and BIT-1..3 retain `parentId = BIT-4`.
    // Meanwhile the queue stays `active` because WOR-1 failed earlier.
    const queueAfterBitLanePr = required((await getQueues())[0], "queueAfterBitLanePr");
    expect(queueAfterBitLanePr.state).toBe("active");
    expect(queueAfterBitLanePr.entries.map((entry) => ({ code: entry.taskCode, state: entry.state }))).toEqual([
      { code: "BIT-1", state: "done" },
      { code: "BIT-2", state: "done" },
      { code: "BIT-3", state: "done" },
      { code: "WOR-1", state: "failed" },
    ]);
    expect((await runFor(bitUmbrella.taskId)).pullRequestUrls).toEqual([bitLanePrUrl]);
    expect((await runFor(bit1.id)).pullRequestUrls).toBeUndefined();
    expect((await getTask(bit1.id)).parentId).toBe(bitUmbrella.taskId);
    expect((await getTask(bit2.id)).parentId).toBe(bitUmbrella.taskId);
    expect((await getTask(bit3.id)).parentId).toBe(bitUmbrella.taskId);

    // 9. Explicitly retry failed WOR-1 on the next level up (`strong`), open WOR's single-task lane PR, and finish the queue.
    const retryRes = await postJson(`/api/work-queue-items/${worFailedEntry.id}/retry`, { level: "strong" });
    expect(retryRes.status).toBe(201);
    const retriedEntry = await retryRes.json<QueueEntryResponse>();
    expect(retriedEntry.resolvedSelection).toMatchObject(STRONG_SELECTION);

    const worRetryLaunch = required(host.launches.at(-1), "worRetryLaunch");
    const worRetryRun = await runFor(wor1.id);
    expect(worRetryLaunch.threadId).not.toBe(worFirstLaunch.threadId);
    expect(worRetryLaunch.launchArgs.clientRequestId).toBe(`wq:${retriedEntry.id}`);
    expect(worRetryLaunch.launchArgs.modelSelection).toMatchObject({
      instanceId: STRONG_SELECTION.providerInstanceId,
      model: STRONG_SELECTION.model,
    });

    const worLanePrUrl = "https://github.com/acme/workouse/pull/7";
    expect(
      (
        await reportGit({
          taskId: "WOR-1",
          runId: worRetryRun.id,
          threadId: worRetryLaunch.threadId,
          shaDigit: "8",
          extra: { pullRequestUrls: [worLanePrUrl] },
        })
      ).isError,
    ).toBeUndefined();
    expect((await callMcp("complete_task", { id: "WOR-1" })).isError).toBeUndefined();
    host.finishThread(worRetryLaunch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);

    // Retry history is preserved (`WOR-1: failed` + `WOR-1: done`) and WOR-1 holds its single-task PR.
    // The failed row is an earlier attempt, so it no longer keeps the queue open.
    expect(await getQueues(false)).toEqual([]);
    const queueAfterRetryDone = required((await getQueues(true))[0], "queueAfterRetryDone");
    expect(queueAfterRetryDone.state).toBe("done");
    expect(queueAfterRetryDone.entries.map((entry) => ({ code: entry.taskCode, state: entry.state }))).toEqual([
      { code: "BIT-1", state: "done" },
      { code: "BIT-2", state: "done" },
      { code: "BIT-3", state: "done" },
      { code: "WOR-1", state: "failed" },
      { code: "WOR-1", state: "done" },
    ]);
    expect((await runFor(wor1.id)).pullRequestUrls).toEqual([worLanePrUrl]);
  }, 60_000);
});
