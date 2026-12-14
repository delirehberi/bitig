import { describe, expect, it } from "vitest";
import { detectWorkStalls } from "./detect";
import { CLEAN_GIT, minutesAgo, run, snapshot, task } from "./fixtures";
import type { WorkStall } from "./types";

const codes = (overrides: Parameters<typeof snapshot>[0]) =>
  detectWorkStalls(snapshot(overrides)).map((stall) => `${stall.subjectId}:${stall.code}`);

describe("stalled tasks (#BIT-456)", () => {
  it.each(["finished", "failed", "stopped"] as const)("flags an in-progress task whose run is %s", (state) => {
    const [stall] = detectWorkStalls(snapshot({ tasks: [task(1)], runs: [run(1, { state })] }));
    expect(stall).toMatchObject({ subject: "task", subjectId: "task-1", code: "run_ended", since: minutesAgo(60) });
    expect(stall?.reason).toContain("BIT-1");
  });

  it("quotes a provider error but not an agent's ordinary last reply", () => {
    const reasonOf = (category: "quota" | "other") =>
      detectWorkStalls(
        snapshot({
          tasks: [task(1)],
          runs: [run(1, { state: "finished", endReason: { category, text: "Last words", at: minutesAgo(60) } })],
        }),
      )[0]?.reason;
    expect(reasonOf("quota")).toContain("Last words");
    expect(reasonOf("other")).not.toContain("Last words");
  });

  it("gives the automatic follow-up its grace time before it flags an ended run", () => {
    const ended = run(1, { state: "finished", updatedAt: minutesAgo(10) });
    expect(codes({ tasks: [task(1)], runs: [ended] })).toEqual([]);
  });

  it("flags a failed run at once, because nothing follows it up", () => {
    const failed = run(1, { state: "failed", updatedAt: minutesAgo(0) });
    expect(codes({ tasks: [task(1)], runs: [failed] })).toEqual(["task-1:run_ended"]);
  });

  it("keeps an open stall when a later write only touched the run", () => {
    const ended = run(1, { state: "finished", updatedAt: minutesAgo(1) });
    const open = { taskId: "task-1" } as WorkStall;
    expect(codes({ tasks: [task(1)], runs: [ended], openStalls: [open] })).toEqual(["task-1:run_ended"]);
  });

  it("flags a run confirmed silent, and an offline one", () => {
    const silent = run(1, { silentSince: minutesAgo(5), lastActivityAt: minutesAgo(20) });
    const offline = run(2, { state: "offline" });
    const stalls = detectWorkStalls(snapshot({ tasks: [task(1), task(2)], runs: [silent, offline] }));
    expect(stalls).toMatchObject([
      { code: "run_silent", since: minutesAgo(20) },
      { code: "host_offline", since: minutesAgo(60) },
    ]);
  });

  it("flags a provider limit only without a retry time, or when the retry is overdue", () => {
    const tasks = [task(1), task(2), task(3)];
    const runs = [
      run(1, { state: "limited" }),
      run(2, { state: "limited", resumeAt: minutesAgo(-60) }),
      run(3, { state: "limited", resumeAt: minutesAgo(30) }),
    ];
    expect(codes({ tasks, runs })).toEqual(["task-1:limit_without_retry", "task-3:limit_without_retry"]);
  });

  it.each([
    { name: "a live run", overrides: {}, state: "working" },
    { name: "a run that asks for approval", overrides: {}, state: "waiting_for_approval" },
    { name: "a task that needs a human", overrides: { needsHuman: "Which one?" }, state: "finished" },
    { name: "a task that awaits approval", overrides: { pendingApproval: true }, state: "finished" },
    { name: "a finished task", overrides: { status: "done" }, state: "finished" },
    { name: "a task back in the backlog", overrides: { status: "todo" }, state: "stopped" },
  ] as const)("leaves $name alone", ({ overrides, state }) => {
    expect(codes({ tasks: [task(1, overrides)], runs: [run(1, { state })] })).toEqual([]);
  });

  it("leaves a run a person paused, and work without a run, alone", () => {
    const paused = run(1, { state: "finished", pauseRequested: true });
    expect(codes({ tasks: [task(1), task(2)], runs: [paused] })).toEqual([]);
  });
});

describe("stalled umbrellas (#BIT-456)", () => {
  const child = task(2, { parentId: "task-1", status: "todo" });

  it("flags a finished umbrella that cannot start its waiting children", () => {
    const [stall] = detectWorkStalls(snapshot({ tasks: [task(1), child], runs: [run(1, { state: "finished" })] }));
    expect(stall).toMatchObject({ subjectId: "task-1", code: "umbrella_missing_git" });
    expect(stall?.reason).toContain("headSha");
  });

  it("flags a finished umbrella with clean Git metadata that left children behind", () => {
    const finished = run(1, { state: "finished", ...CLEAN_GIT });
    expect(codes({ tasks: [task(1), child], runs: [finished] })).toEqual(["task-1:run_ended"]);
  });

  it("flags an umbrella that waits on children when none of them runs", () => {
    const waiting = run(1, { state: "waiting_subagent" });
    expect(codes({ tasks: [task(1), child], runs: [waiting] })).toEqual(["task-1:umbrella_children_idle"]);
  });

  it.each(["waiting_subagent", "finished"] as const)("leaves a %s umbrella alone while a child runs", (state) => {
    const tasks = [task(1), task(2, { parentId: "task-1" }), task(3, { parentId: "task-1", status: "todo" })];
    expect(codes({ tasks, runs: [run(1, { state }), run(2)] })).toEqual([]);
  });

  it("leaves a failed child to its umbrella while that session runs", () => {
    const tasks = [task(1), task(2, { parentId: "task-1" })];
    const runs = [run(1), run(2, { state: "failed" })];
    expect(codes({ tasks, runs })).toEqual([]);
  });

  it("reports a silent child on the child, not on its umbrella too", () => {
    const tasks = [task(1), task(2, { parentId: "task-1" })];
    const runs = [run(1, { state: "waiting_subagent" }), run(2, { silentSince: minutesAgo(30) })];
    expect(codes({ tasks, runs })).toEqual(["task-2:run_silent"]);
  });

  it("leaves an umbrella alone while a child waits on a person", () => {
    const tasks = [task(1), task(2, { parentId: "task-1", needsHuman: "Which one?" })];
    const runs = [run(1, { state: "waiting_subagent" }), run(2, { state: "finished" })];
    expect(codes({ tasks, runs })).toEqual([]);
  });
});
