import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentRun, RunEndReason } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import { LATER, PARENT_TASK_ID, runInput, setupAgentRuns } from "./test-helpers/t3-store-fixtures";

const REASON: RunEndReason = { category: "quota", text: "Usage limit reached", at: "2026-11-03T11:00:00.000Z" };

describe("T3D1Store run end reasons (#BIT-459)", () => {
  let store: T3D1Store;

  beforeEach(async () => {
    await setupAgentRuns();
    store = new T3D1Store(env.DB);
  });

  async function failedRun(): Promise<AgentRun> {
    await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-1"));
    const failed = await store.updateAgentRunState(PARENT_TASK_ID, { state: "failed", now: LATER });
    const saved = failed && (await store.endReasons.save(failed, REASON));
    if (!saved) throw new Error("the end reason was not saved");
    return saved;
  }

  it("keeps the reason while the run is ended or limited and clears it when the run works again", async () => {
    const failed = await failedRun();
    expect(failed.endReason).toEqual(REASON);

    const limited = await store.claimAgentRunFailover(failed, { state: "limited" }, LATER);
    expect(limited?.endReason).toEqual(REASON);

    const working = await store.updateAgentRunState(PARENT_TASK_ID, { state: "working" });
    expect(working?.endReason).toBeUndefined();
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.endReason).toBeUndefined();
  });

  it("keeps a silent run's reason until the silence is cleared", async () => {
    const run = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-1"));
    await store.setAgentRunSilentSince(run, LATER);
    await store.endReasons.save(run, REASON);
    expect(await store.getAgentRunByTaskId(PARENT_TASK_ID)).toMatchObject({ endReason: REASON });

    const active = await store.setAgentRunSilentSince(run, null);
    expect(active?.silentSince).toBeUndefined();
    expect(active?.endReason).toBeUndefined();
  });

  it("drops the reason when the task is relaunched", async () => {
    await failedRun();
    const relaunched = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-2"));
    expect(relaunched.endReason).toBeUndefined();
  });

  it("does not store a reason read from a thread or state the run has left", async () => {
    const failed = await failedRun();
    await store.updateAgentRunState(PARENT_TASK_ID, { state: "working" });
    expect(await store.endReasons.save(failed, REASON)).toBeUndefined();
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.endReason).toBeUndefined();
  });
});
