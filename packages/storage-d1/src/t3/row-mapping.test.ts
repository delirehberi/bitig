import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRunRecord, TaskRunProfileRecord } from "../schema";
import { toAgentRun } from "./agent-run-row";
import { toStoredTaskRunProfile } from "./task-run-profiles";

const TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabc2f";
const STARTED_AT = Date.parse("2026-11-03T10:00:00.000Z");
const DIFF_STAT = { filesChanged: 2, insertions: 10, deletions: 3 };

function runRow(overrides: Partial<AgentRunRecord>): AgentRunRecord {
  return {
    id: "01a14ecf-281e-7436-8c52-a524c5fabc31",
    taskId: TASK_ID,
    hostId: null,
    t3ProjectId: "t3-project",
    threadId: "thread-1",
    link: null,
    state: "working",
    pauseRequested: false,
    controlRequestId: null,
    controlLockedUntil: 0,
    awaitingApproval: null,
    branch: null,
    headSha: null,
    diffStat: null,
    pullRequestUrls: null,
    elapsedMs: null,
    lastActivityAt: null,
    silentSince: null,
    endReason: null,
    resumeAt: null,
    failoverAttempt: 0,
    transientFailures: 0,
    providerHistory: null,
    model: null,
    providerInstanceId: null,
    modelOptions: null,
    modelSource: null,
    levelKey: null,
    modelSkipReason: null,
    workspaceStrategy: null,
    parentTaskId: null,
    waitingForTaskId: null,
    hierarchyMode: null,
    roleId: null,
    roleTemplateVersion: null,
    roleForkedFromVersion: null,
    startedBy: null,
    startedAt: STARTED_AT,
    updatedAt: STARTED_AT,
    ...overrides,
  };
}

function profileRow(overrides: Partial<TaskRunProfileRecord>): TaskRunProfileRecord {
  return {
    taskId: TASK_ID,
    levelKey: null,
    providerInstanceId: null,
    model: null,
    options: null,
    touches: null,
    parallelSafe: null,
    source: "agent",
    reason: null,
    confidence: null,
    updatedBy: null,
    updatedAt: STARTED_AT,
    ...overrides,
  };
}

describe("toAgentRun Git metadata", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads the diff counts and worktree fields from a flat envelope", () => {
    const envelope = { ...DIFF_STAT, worktreePath: "/tmp/tree", dirty: false, changedPaths: ["a.ts"] };
    expect(toAgentRun(runRow({ diffStat: JSON.stringify(envelope) }))).toMatchObject({
      diffStat: DIFF_STAT,
      worktreePath: "/tmp/tree",
      dirty: false,
      changedPaths: ["a.ts"],
    });
  });

  it("reads diff counts nested under diffStat", () => {
    expect(toAgentRun(runRow({ diffStat: JSON.stringify({ diffStat: DIFF_STAT }) })).diffStat).toEqual(DIFF_STAT);
  });

  it("keeps the run and its valid fields readable when stored metadata is invalid", () => {
    const run = toAgentRun(
      runRow({
        branch: "feat/x",
        diffStat: JSON.stringify({ ...DIFF_STAT, insertions: -1, dirty: "yes", worktreePath: "/tmp/tree" }),
        pullRequestUrls: "{not json",
        modelOptions: "{not json",
      }),
    );
    expect(run).toMatchObject({ branch: "feat/x", worktreePath: "/tmp/tree", threadId: "thread-1" });
    for (const key of ["diffStat", "dirty", "pullRequestUrls", "modelOptions"]) {
      expect(run).not.toHaveProperty(key);
    }
  });

  it("keeps the run readable when its stored end reason has a category Bitig does not know (#BIT-459)", () => {
    const endReason = { category: "quota", text: "Usage limit reached", at: "2026-11-03T11:00:00.000Z" } as const;
    expect(toAgentRun(runRow({ endReason })).endReason).toEqual(endReason);

    const unknown = { ...endReason, category: "retired" } as unknown as AgentRunRecord["endReason"];
    const run = toAgentRun(runRow({ endReason: unknown }));
    expect(run.threadId).toBe("thread-1");
    expect(run.endReason).toBeUndefined();
  });
});

describe("toStoredTaskRunProfile", () => {
  it("reads a lone effort option as the profile's effort", () => {
    const options = [
      { id: "fastMode", value: true },
      { id: "reasoningEffort", value: " high " },
    ];
    const profile = toStoredTaskRunProfile(profileRow({ options }));
    expect(profile.effort).toBe("high");
    expect(profile.selection).toBeUndefined();
  });

  it("keeps options on the selection when a model is stored", () => {
    const options = [{ id: "effort", value: "high" }];
    const profile = toStoredTaskRunProfile(profileRow({ providerInstanceId: "codex", model: "gpt", options }));
    expect(profile.selection).toEqual({ providerInstanceId: "codex", model: "gpt", options });
    expect(profile.effort).toBeUndefined();
  });
});
