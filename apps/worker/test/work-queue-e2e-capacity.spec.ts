import { beforeEach, describe, expect, it } from "vitest";
import {
  required,
  runFor,
  saveAgentProfile,
  reportGit,
  setUp,
  request,
  postJson,
  callMcp,
  createMappedProject,
  createTask,
  getTask,
  getQueues,
  host,
  queueStore,
  HOST_ID,
  type ConfirmResponse,
  type StartReadyChildrenResult,
} from "./helpers/work-queue-e2e";

describe("Work queue end-to-end: prompt to lane pull requests (#BIT-207)", () => {
  beforeEach(setUp);

  it("enforces maxParallelRuns across lanes and lets a single-task lane ship its PR even when the multi-task umbrella lane hits a failure", async () => {
    await queueStore.setHostMaxParallelRuns(HOST_ID, 2);

    const bitProject = await createMappedProject("Bitig", "BIT");
    const worProject = await createMappedProject("Workouse", "WOR");

    const bit1 = await createTask(bitProject.id, "Schema validation", { order: 1 });
    const bit2 = await createTask(bitProject.id, "Worker endpoint", { order: 2 });
    const wor1 = await createTask(worProject.id, "Landing copy fix", { order: 1 });

    await saveAgentProfile(bit1.id, "standard", "packages/core/src/**");
    await saveAgentProfile(bit2.id, "standard", "apps/worker/src/**");
    await saveAgentProfile(wor1.id, "cheap", "src/pages/**");

    const confirmRes = await postJson("/api/work-queue", {
      prompt: "BIT-1, BIT-2 and WOR-1",
      items: ["BIT-1", "BIT-2", "WOR-1"],
      approvals: [],
      overrides: [],
    });
    expect(confirmRes.status).toBe(201);
    const confirmed = await confirmRes.json<ConfirmResponse>();
    const bitUmbrella = required(confirmed.umbrellas[0], "bitUmbrella");

    // Both host slots (cap = 2) are now occupied by BIT-3 (umbrella) and WOR-1 (single-task lane).
    expect(host.launches).toHaveLength(2);
    const umbrellaLaunch = required(
      host.launches.find((launch) => launch.projectId === "t3-bit"),
      "umbrellaLaunch",
    );
    const worLaunch = required(
      host.launches.find((launch) => launch.projectId === "t3-wor"),
      "worLaunch",
    );
    const umbrellaRun = await runFor(bitUmbrella.taskId);

    await reportGit({ taskId: "BIT-3", runId: umbrellaRun.id, threadId: umbrellaLaunch.threadId, shaDigit: "a" });

    // A child's own umbrella hands it its slot, so lower the cap to 1: WOR-1 alone fills the host
    // and starting children hits `cap_reached`.
    await queueStore.setHostMaxParallelRuns(HOST_ID, 1);
    const cappedBatchRes = await callMcp("start_ready_children", { parentTaskId: "BIT-3" });
    expect(cappedBatchRes.isError).toBeUndefined();
    const cappedBatch = JSON.parse(cappedBatchRes.text) as StartReadyChildrenResult;
    expect(cappedBatch.started).toEqual([]);
    expect(cappedBatch.skipped).toEqual(
      expect.arrayContaining([expect.objectContaining({ taskId: bit1.id, reason: "cap_reached" })]),
    );

    // Pause BIT-3 (`needsHuman`) due to a lane blocker -> WOR-1 is completely unaffected, opens its PR, and moves to `done`.
    expect(
      (await callMcp("update_task", { id: "BIT-3", needsHuman: "Merge conflict in worker routes" })).isError,
    ).toBeUndefined();

    const worRun = await runFor(wor1.id);
    const worPrUrl = "https://github.com/acme/workouse/pull/19";
    await reportGit({
      taskId: "WOR-1",
      runId: worRun.id,
      threadId: worLaunch.threadId,
      shaDigit: "b",
      extra: { pullRequestUrls: [worPrUrl] },
    });
    expect((await callMcp("complete_task", { id: "WOR-1" })).isError).toBeUndefined();
    host.finishThread(worLaunch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);

    const openQueue = required((await getQueues())[0], "openQueue");
    expect(openQueue.entries.map((entry) => ({ code: entry.taskCode, state: entry.state }))).toEqual([
      { code: "BIT-1", state: "waiting" },
      { code: "BIT-2", state: "waiting" },
      { code: "WOR-1", state: "done" },
    ]);
    expect(required(openQueue.entries[0], "first entry").waitingReason).toContain(
      "Lane paused: Merge conflict in worker routes",
    );
    expect((await runFor(wor1.id)).pullRequestUrls).toEqual([worPrUrl]);

    // Stop the paused umbrella run and skip unstarted BIT-1 and BIT-2: they detach from BIT-3 and the queue closes as `done`.
    host.finishThread(umbrellaLaunch.threadId);
    expect((await request("/api/t3/runs")).status).toBe(200);
    const bit1Entry = required(
      openQueue.entries.find((entry) => entry.taskCode === "BIT-1"),
      "bit1Entry",
    );
    const bit2Entry = required(
      openQueue.entries.find((entry) => entry.taskCode === "BIT-2"),
      "bit2Entry",
    );
    expect((await postJson(`/api/work-queue-items/${bit1Entry.id}/skip`)).status).toBe(200);
    expect((await postJson(`/api/work-queue-items/${bit2Entry.id}/skip`)).status).toBe(200);

    expect((await getTask(bit1.id)).parentId).toBeUndefined();
    expect((await getTask(bit2.id)).parentId).toBeUndefined();
    expect(await getQueues(false)).toEqual([]);
    const doneQueue = required((await getQueues(true))[0], "doneQueue");
    expect(doneQueue.state).toBe("done");
  }, 60_000);
});
