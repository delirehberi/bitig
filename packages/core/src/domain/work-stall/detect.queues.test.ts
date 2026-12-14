import { describe, expect, it } from "vitest";
import { detectWorkStalls } from "./detect";
import { CLEAN_GIT, entry, minutesAgo, queueOf, run, snapshot, task } from "./fixtures";
import { workStallActions } from "./types";

const codes = (overrides: Parameters<typeof snapshot>[0]) =>
  detectWorkStalls(snapshot(overrides)).map((stall) => `${stall.subjectId}:${stall.code}`);

const todo = (number: number, overrides: Parameters<typeof task>[1] = {}) =>
  task(number, { status: "todo", ...overrides });

describe("stalled queue entries (#BIT-456)", () => {
  const dependent = todo(2, { dependsOn: ["task-1"] });

  it("flags an entry whose dependency is stalled, with the dependency's reason", () => {
    const stalls = detectWorkStalls(
      snapshot({
        tasks: [task(1), dependent],
        runs: [run(1, { state: "failed", updatedAt: minutesAgo(20) })],
        queues: [queueOf([entry(2)], { updatedAt: minutesAgo(10) })],
      }),
    );
    expect(stalls).toMatchObject([
      { subject: "task", subjectId: "task-1", code: "run_ended", queueEntryId: null },
      { subject: "queue_entry", subjectId: "entry-2", code: "dependency_stalled", since: minutesAgo(20) },
    ]);
    expect(stalls[1]?.reason).toContain("The run of BIT-1 failed");
  });

  it("flags an entry whose dependency nobody works on", () => {
    expect(codes({ tasks: [todo(1), dependent], queues: [queueOf([entry(2)])] })).toEqual([
      "entry-2:dependency_not_started",
      "queue:queue_no_progress",
    ]);
  });

  it.each([
    { name: "runs", dependency: task(1), runs: [run(1)] },
    { name: "waits on a person", dependency: task(1, { needsHuman: "Which one?" }), runs: [] },
    { name: "awaits approval", dependency: todo(1, { pendingApproval: true }), runs: [] },
    { name: "has a retry time", dependency: task(1), runs: [run(1, { state: "limited", resumeAt: minutesAgo(-60) })] },
    { name: "is worked on outside T3", dependency: task(1), runs: [] },
  ])("leaves an entry and its queue alone while its dependency $name", ({ dependency, runs }) => {
    expect(codes({ tasks: [dependency, dependent], runs, queues: [queueOf([entry(2)])] })).toEqual([]);
  });

  it("flags an entry whose finished dependency nobody will merge", () => {
    const umbrella = task(9);
    const tasks = [
      umbrella,
      task(1, { status: "done", parentId: "task-9" }),
      todo(2, { dependsOn: ["task-1"], parentId: "task-9" }),
    ];
    const entries = [entry(1, { state: "running", umbrellaTaskId: "task-9" }), entry(2, { umbrellaTaskId: "task-9" })];
    const input = { tasks, queues: [queueOf(entries, { updatedAt: minutesAgo(1) })] };
    const finished = run(9, { state: "finished", ...CLEAN_GIT, updatedAt: minutesAgo(20) });
    expect(codes({ ...input, runs: [finished] })).toEqual(["entry-2:dependency_unmerged"]);
    expect(codes({ ...input, runs: [run(9)] })).toEqual([]);
    const child = { parentTaskId: "task-9", childTaskId: "task-1", state: "done" as const };
    const merged = [{ ...child, startedAt: minutesAgo(90), mergedAt: minutesAgo(80) }];
    expect(codes({ ...input, runs: [finished], runChildren: merged })).toEqual([]);
  });

  it("flags a failed entry and one whose project has no host", () => {
    const failed = entry(1, { state: "failed", waitingReason: "Launch failed: boom" });
    const queues = [queueOf([failed], { updatedAt: minutesAgo(1) })];
    const [stall] = detectWorkStalls(snapshot({ tasks: [todo(1)], queues }));
    expect(stall).toMatchObject({ subjectId: "entry-1", code: "queue_entry_failed" });
    expect(stall?.reason).toContain("Launch failed: boom");
    const unhosted = [queueOf([entry(1)], { updatedAt: minutesAgo(1) })];
    expect(codes({ tasks: [todo(1)], queues: unhosted, hostedProjectIds: new Set() })).toEqual([
      "entry-1:host_not_connected",
    ]);
  });

  it("reports a started item once, on its task, with the entry that holds it", () => {
    const stalls = detectWorkStalls(
      snapshot({
        tasks: [task(1)],
        runs: [run(1, { state: "failed", updatedAt: minutesAgo(20) })],
        queues: [queueOf([entry(1, { state: "running" })], { updatedAt: minutesAgo(1) })],
      }),
    );
    expect(stalls).toMatchObject([{ subject: "task", code: "run_ended", queueId: "queue", queueEntryId: "entry-1" }]);
  });
});

describe("stalled queues (#BIT-456)", () => {
  it("flags a queue without progress, however recently a waiting reason changed", () => {
    const waiting = entry(1, { waitingReason: "Launch is held", updatedAt: minutesAgo(1) });
    const [stall] = detectWorkStalls(snapshot({ tasks: [todo(1)], queues: [queueOf([waiting])] }));
    expect(stall).toMatchObject({ subject: "queue", code: "queue_no_progress", since: minutesAgo(120), taskId: null });
    expect(stall?.reason).toContain("BIT-1: Launch is held");
  });

  it("counts a finished item as progress", () => {
    const done = entry(1, { state: "done", updatedAt: minutesAgo(5) });
    const queues = [queueOf([done, entry(2)])];
    expect(codes({ tasks: [task(1, { status: "done" }), todo(2)], queues })).toEqual([]);
    expect(codes({ tasks: [task(1, { status: "done" }), todo(2)], queues, queueIdleMs: 4 * 60_000 })).toEqual([
      "queue:queue_no_progress",
    ]);
  });

  it("leaves a queue alone while one item runs, or while a provider or a host slot is awaited", () => {
    const queues = [queueOf([entry(1, { state: "running" }), entry(2)])];
    expect(codes({ tasks: [task(1), todo(2)], runs: [run(1)], queues })).toEqual([]);
    const held = { heldEntryIds: new Set(["entry-2"]) };
    expect(codes({ tasks: [todo(2)], queues: [queueOf([entry(2)])], ...held })).toEqual([]);
  });

  it("flags a paused queue only when the expired T3 sign-in paused it", () => {
    const queues = [queueOf([entry(1)], { state: "paused" })];
    expect(codes({ tasks: [todo(1)], queues })).toEqual([]);
    expect(codes({ tasks: [todo(1)], queues, signedOutQueueIds: new Set(["queue"]) })).toEqual([
      "queue:host_sign_in_expired",
    ]);
  });
});

describe("stall actions (#BIT-456)", () => {
  it("offers only the actions that can work", () => {
    expect(workStallActions({ code: "run_ended", subject: "task", queueEntryId: null })).toEqual(["restart", "skip"]);
    expect(workStallActions({ code: "run_ended", subject: "task", queueEntryId: "entry" })).toEqual([
      "restart",
      "skip",
      "remove",
    ]);
    expect(workStallActions({ code: "dependency_stalled", subject: "queue_entry", queueEntryId: "entry" })).toEqual([
      "skip",
      "remove",
    ]);
    expect(workStallActions({ code: "queue_no_progress", subject: "queue", queueEntryId: null })).toEqual(["restart"]);
  });
});
