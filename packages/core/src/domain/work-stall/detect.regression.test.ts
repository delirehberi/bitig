import { describe, expect, it } from "vitest";
import { UMBRELLA_MISSING_GIT_NEEDS_HUMAN_PREFIX } from "./clean-git";
import { detectWorkStalls } from "./detect";
import { CLEAN_GIT, entry, minutesAgo, queueOf, run, snapshot, task } from "./fixtures";

const codes = (overrides: Parameters<typeof snapshot>[0]) =>
  detectWorkStalls(snapshot(overrides)).map((stall) => `${stall.subjectId}:${stall.code}`);

describe("work-stall regression rules (#BIT-458)", () => {
  const child = task(2, { parentId: "task-1", status: "todo" });

  it.each([
    { name: "missing headSha", git: { ...CLEAN_GIT, headSha: null }, expectedField: "headSha" },
    { name: "dirty worktree", git: { ...CLEAN_GIT, dirty: true }, expectedField: "dirty: false" },
    { name: "no git metadata at all", git: {}, expectedField: "headSha" },
  ])("flags umbrella_missing_git immediately on finish ($name) without waiting for grace", ({ git, expectedField }) => {
    const finished = run(1, { state: "finished", updatedAt: minutesAgo(0), ...git });
    const [stall] = detectWorkStalls(snapshot({ tasks: [task(1), child], runs: [finished] }));
    expect(stall).toMatchObject({ subject: "task", subjectId: "task-1", code: "umbrella_missing_git" });
    expect(stall?.reason).toContain(expectedField);
  });

  it("still opens umbrella_missing_git when BIT-455 auto-flagged needsHuman, but leaves genuine human waits alone", () => {
    const autoNotice = `${UMBRELLA_MISSING_GIT_NEEDS_HUMAN_PREFIX} (headSha). Resume the umbrella.`;
    const finished = run(1, { state: "finished", updatedAt: minutesAgo(45) });
    const queue = queueOf([entry(2, { umbrellaTaskId: "task-1" })], { updatedAt: minutesAgo(45) });

    const autoStalls = detectWorkStalls(
      snapshot({ tasks: [task(1, { needsHuman: autoNotice }), child], runs: [finished], queues: [queue] }),
    );
    expect(autoStalls.map((stall) => `${stall.subjectId}:${stall.code}`)).toEqual([
      "task-1:umbrella_missing_git",
      "queue:queue_no_progress",
    ]);

    const humanStalls = detectWorkStalls(
      snapshot({
        tasks: [task(1, { needsHuman: "Need a product decision" }), child],
        runs: [finished],
        queues: [queue],
      }),
    );
    expect(humanStalls).toEqual([]);
  });

  it("never flags legitimate waits: no T3 run, needsHuman, pendingApproval, paused, progressing dep, running child, future retry", () => {
    const umbrella = task(5);
    const runningChild = task(6, { parentId: umbrella.id });
    const waitingChild = task(7, { parentId: umbrella.id, status: "todo" });
    const runningDep = task(8);
    const blockedTask = task(9, { status: "todo", dependsOn: [runningDep.id] });
    const tasks = [
      task(1), // in_progress with NO T3 run (person or agent outside T3)
      task(2, { needsHuman: "Which region?" }),
      task(3, { pendingApproval: true }),
      task(4), // person-paused run
      umbrella,
      runningChild,
      waitingChild,
      runningDep,
      blockedTask,
      task(10), // limited with future resumeAt
    ];
    const runs = [
      run(2, { state: "finished" }),
      run(3, { state: "finished" }),
      run(4, { state: "finished", pauseRequested: true }),
      run(5, { state: "waiting_subagent" }),
      run(6, { state: "working" }),
      run(8, { state: "working" }),
      run(10, { state: "limited", resumeAt: minutesAgo(-30) }),
    ];
    const queues = [queueOf([entry(9)])];
    expect(codes({ tasks, runs, queues })).toEqual([]);
  });

  it("flags queue_no_progress once STALLED_QUEUE_MINUTES passes, ignoring waitingReason churn", () => {
    const waiting = entry(1, { createdAt: minutesAgo(30), updatedAt: minutesAgo(1), waitingReason: "Still held" });
    const queueAt29 = queueOf([{ ...waiting, createdAt: minutesAgo(29) }], { updatedAt: minutesAgo(29) });
    const queueAt30 = queueOf([waiting], { updatedAt: minutesAgo(30) });

    expect(codes({ tasks: [task(1, { status: "todo" })], queues: [queueAt29] })).toEqual([]);
    const [stall] = detectWorkStalls(snapshot({ tasks: [task(1, { status: "todo" })], queues: [queueAt30] }));
    expect(stall).toMatchObject({ subject: "queue", subjectId: "queue", code: "queue_no_progress" });
    expect(stall?.reason).toContain("30 minutes");
  });
});
