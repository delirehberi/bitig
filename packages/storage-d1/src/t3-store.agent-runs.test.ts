import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import { T3_REQUEST_LEASE_MS } from "./t3-request-store";
import { T3D1Store } from "./t3-store";
import {
  CHILD_TASK_ID,
  LATER,
  PARENT_TASK_ID,
  STARTED_AT,
  runInput,
  setupAgentRuns,
} from "./test-helpers/t3-store-fixtures";

describe("T3D1Store umbrella and child runs (BIT-141)", () => {
  beforeEach(setupAgentRuns);

  it("persists agent_runs.hierarchy_mode for in-flight legacy vs explicit runs", async () => {
    const store = new T3D1Store(env.DB);
    const legacy = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-legacy", { hierarchyMode: "legacy" }));
    expect(legacy.hierarchyMode).toBe("legacy");
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.hierarchyMode).toBe("legacy");

    const explicit = await store.saveAgentRun(
      runInput(CHILD_TASK_ID, "thread-explicit", { parentTaskId: PARENT_TASK_ID, hierarchyMode: "explicit" }),
    );
    expect(explicit.hierarchyMode).toBe("explicit");
    expect((await store.getAgentRunByTaskId(CHILD_TASK_ID))?.hierarchyMode).toBe("explicit");
  });

  it("round trips Git metadata, preserves missing values, clears explicit values, and rejects stale reports", async () => {
    const store = new T3D1Store(env.DB);
    const run = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent"));
    expect(run.branch).toBeUndefined();
    const metadata = {
      branch: "feature/bit-162",
      headSha: "a".repeat(40),
      worktreePath: "/tmp/worktrees/bit-162",
      dirty: false,
      uncommittedChanges: false,
      changedPaths: ["packages/core/src/domain/t3.ts"],
      diffStat: { filesChanged: 2, insertions: 8, deletions: 3 },
      pullRequestUrls: ["https://github.com/example/repo/pull/1"],
    };
    await store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, metadata, LATER);
    expect(await store.getAgentRunByTaskId(run.taskId)).toMatchObject(metadata);
    await store.updateAgentRunGitMetadata(run.taskId, run.id, undefined, { branch: "run-id-only" }, LATER);
    expect(await store.getAgentRunByTaskId(run.taskId)).toMatchObject({ ...metadata, branch: "run-id-only" });
    await store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, { branch: "renamed" });
    expect(await store.getAgentRunByTaskId(run.taskId)).toMatchObject({ ...metadata, branch: "renamed" });
    expect(
      await store.updateAgentRunGitMetadata(run.taskId, undefined, undefined, { branch: "wrong" }),
    ).toBeUndefined();
    expect(
      await store.updateAgentRunGitMetadata(run.taskId, run.id, "stale-thread", { branch: "wrong" }),
    ).toBeUndefined();
    expect(
      await store.updateAgentRunGitMetadata(run.taskId, defaultIdGenerator(), undefined, { branch: "wrong" }),
    ).toBeUndefined();
    expect(
      await store.updateAgentRunGitMetadata(run.taskId, defaultIdGenerator(), run.threadId, { branch: "wrong" }),
    ).toBeUndefined();
    await store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, {
      branch: null,
      headSha: null,
      worktreePath: null,
      dirty: null,
      uncommittedChanges: null,
      changedPaths: null,
      diffStat: null,
      pullRequestUrls: [],
    });
    expect(await store.getAgentRunByTaskId(run.taskId)).toMatchObject({ pullRequestUrls: [] });
    expect((await store.getAgentRunByTaskId(run.taskId))?.headSha).toBeUndefined();
    expect((await store.getAgentRunByTaskId(run.taskId))?.worktreePath).toBeUndefined();
    expect((await store.getAgentRunByTaskId(run.taskId))?.changedPaths).toBeUndefined();
    await store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, metadata);
    const replacement = await store.saveAgentRun(runInput(PARENT_TASK_ID, "replacement"));
    // A relaunch keeps prior git metadata so a failed restart cannot erase the checkout (#BIT-422).
    expect(replacement).toMatchObject({
      branch: metadata.branch,
      worktreePath: metadata.worktreePath,
      pullRequestUrls: metadata.pullRequestUrls,
    });
    expect(replacement.threadId).toBe("replacement");
  });

  it("links a child run to its parent and lets exactly one caller claim the parent's wait", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent"));
    const child = await store.saveAgentRun(runInput(CHILD_TASK_ID, "thread-child", { parentTaskId: PARENT_TASK_ID }));
    expect(child.parentTaskId).toBe(PARENT_TASK_ID);
    expect(await store.getAgentRunByTaskId(CHILD_TASK_ID)).toEqual(child);

    const waiting = await store.setAgentRunWaitingFor(PARENT_TASK_ID, { childTaskId: CHILD_TASK_ID, now: LATER });
    expect(waiting).toMatchObject({ state: "waiting_subagent", waitingForTaskId: CHILD_TASK_ID });
    expect(await store.getAgentRunByTaskId(PARENT_TASK_ID)).toEqual(waiting);
    expect((await store.listAgentRunsWaitingFor(CHILD_TASK_ID)).map((r) => r.taskId)).toEqual([PARENT_TASK_ID]);

    // A state reconciliation keeps the wait pointer.
    await store.updateAgentRunState(PARENT_TASK_ID, { state: "working" });
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.waitingForTaskId).toBe(CHILD_TASK_ID);

    const claimed = await store.claimAgentRunWaitingFor(PARENT_TASK_ID, CHILD_TASK_ID, {
      state: "working",
      now: LATER,
    });
    expect(claimed?.state).toBe("working");
    expect(claimed?.waitingForTaskId).toBeUndefined();
    expect(await store.claimAgentRunWaitingFor(PARENT_TASK_ID, CHILD_TASK_ID, { state: "working" })).toBeUndefined();
    expect(await store.listAgentRunsWaitingFor(CHILD_TASK_ID)).toEqual([]);
    expect(await store.setAgentRunWaitingFor("missing", { childTaskId: CHILD_TASK_ID })).toBeUndefined();
  });

  it("drops the wait on relaunch and clears links when a linked task is deleted", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent"));
    await store.saveAgentRun(runInput(CHILD_TASK_ID, "thread-child", { parentTaskId: PARENT_TASK_ID }));
    await store.setAgentRunWaitingFor(PARENT_TASK_ID, { childTaskId: CHILD_TASK_ID });

    const relaunched = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent-2"));
    expect(relaunched.waitingForTaskId).toBeUndefined();
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.waitingForTaskId).toBeUndefined();

    await env.DB.prepare("PRAGMA foreign_keys = ON").run();
    await env.DB.prepare("DELETE FROM tasks WHERE id = ?").bind(PARENT_TASK_ID).run();
    expect((await store.getAgentRunByTaskId(CHILD_TASK_ID))?.parentTaskId).toBeUndefined();
  });

  it("enqueues launches and replies in order, enforces single-flight claims with token fencing, and cancels unattempted requests (BIT-161)", async () => {
    const store = new T3D1Store(env.DB);
    const runId = defaultIdGenerator();
    await store.requests.enqueue({
      id: runId,
      hostId: "host-1",
      taskId: PARENT_TASK_ID,
      kind: "launch",
      payload: JSON.stringify({ title: "BIT-1", prompt: "go" }),
      now: STARTED_AT,
      launch: {
        id: runId,
        taskId: PARENT_TASK_ID,
        hostId: "host-1",
        t3ProjectId: "t3-project",
        threadId: `queued:${runId}`,
        state: "queued",
        model: "claude-opus-4-7",
        providerInstanceId: "prov-claude",
        modelOptions: [{ id: "effort", value: "high" }],
        workspaceStrategy: "worktree",
        startedBy: "emre",
        startedAt: STARTED_AT,
        updatedAt: STARTED_AT,
      },
    });

    expect(await store.requests.hasPending(PARENT_TASK_ID)).toBe(true);
    expect(await store.requests.listPendingTaskIds()).toEqual([PARENT_TASK_ID]);
    const queuedRun = await store.getAgentRunByTaskId(PARENT_TASK_ID);
    expect(queuedRun).toMatchObject({
      id: runId,
      hostId: "host-1",
      state: "queued",
      threadId: `queued:${runId}`,
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
      modelOptions: [{ id: "effort", value: "high" }],
    });

    // Duplicate launch enqueue while pending is ignored
    const secondRunId = defaultIdGenerator();
    await store.requests.enqueue({
      id: secondRunId,
      hostId: "host-2",
      taskId: PARENT_TASK_ID,
      kind: "launch",
      payload: JSON.stringify({ title: "duplicate" }),
      now: LATER,
      launch: {
        id: secondRunId,
        taskId: PARENT_TASK_ID,
        hostId: "host-2",
        t3ProjectId: "t3-project",
        threadId: `queued:${secondRunId}`,
        state: "queued",
        startedAt: LATER,
        updatedAt: LATER,
      },
    });
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.id).toBe(runId);

    // Follow-up reply can be enqueued behind the launch
    const replyId = defaultIdGenerator();
    await store.requests.enqueue({
      id: replyId,
      hostId: "host-1",
      taskId: PARENT_TASK_ID,
      kind: "reply",
      payload: JSON.stringify({ prompt: "follow-up" }),
      now: LATER,
    });

    // Only one caller can claim while the lease is active
    const claimed1 = await store.requests.claim(PARENT_TASK_ID, "token-1", STARTED_AT);
    expect(claimed1).toMatchObject({
      id: runId,
      host_id: "host-1",
      kind: "launch",
      claim_token: "token-1",
      attempted: 0,
    });
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.state).toBe("working");
    expect(await store.requests.claim(PARENT_TASK_ID, "token-2", STARTED_AT + 1000)).toBeNull();

    // After lease expiry, a new caller can re-claim and fence out the stale token
    const expiredAt = STARTED_AT + T3_REQUEST_LEASE_MS + 1;
    const reclaimed = await store.requests.claim(PARENT_TASK_ID, "token-2", expiredAt);
    expect(reclaimed).toMatchObject({ id: runId, host_id: "host-1", claim_token: "token-2" });
    expect(await store.requests.markAttempted(runId, "token-1")).toBe(false);
    expect(await store.requests.markAttempted(runId, "token-2")).toBe(true);

    if (!reclaimed) {
      throw new Error("Expected reclaimed request");
    }
    // Finishing the launch while the reply is still queued keeps agent_runs.state = 'queued' until the reply drains
    await store.requests.finish(reclaimed, "delivered", expiredAt);
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.state).toBe("queued");

    // Unattempted reply can be cancelled before it is claimed
    expect(await store.requests.cancel(PARENT_TASK_ID, expiredAt + 100)).toBe(true);
    expect(await store.requests.hasPending(PARENT_TASK_ID)).toBe(false);
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.state).toBe("stopped");
  });
});
