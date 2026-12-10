import { describe, expect, it } from "vitest";
import type { Project, Task } from "./types";
import { LEFT_OFF_IN_PROGRESS_LIMIT, LEFT_OFF_RECENT_LIMIT, lastTouch, whereYouLeftOff } from "./where-you-left-off";
import type { AgentRun } from "./t3/agent-run";
import { whileYouWereAway } from "./where-you-left-off";

function project(n: number, overrides: Partial<Project> = {}): Project {
  return {
    id: `01940000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`,
    name: `Project ${String(n)}`,
    description: "",
    kind: "hobby",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    ...overrides,
  };
}

let nextTaskId = 100;
function task(projectId: string, updatedAt: string, overrides: Partial<Task> = {}): Task {
  nextTaskId += 1;
  return {
    id: `01940000-0000-7000-8000-000000000${String(nextTaskId)}`,
    projectId,
    title: `Task ${String(nextTaskId)}`,
    description: "",
    status: "todo",
    isPublic: false,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt,
    ...overrides,
  };
}

function run(forTask: Task, state: AgentRun["state"], updatedAt: string): AgentRun {
  const taskNumber = String(forTask.number ?? 1);
  return {
    id: `01940000-0000-7000-8000-000000000${taskNumber.padStart(4, "0")}`,
    taskId: forTask.id,
    t3ProjectId: "t3-project",
    threadId: `thread-${taskNumber}`,
    state,
    startedAt: "2026-10-20T00:00:00.000Z",
    updatedAt,
  };
}

const LAST_DISMISSED_AT = "2026-10-20T00:00:00.000Z";

describe("lastTouch", () => {
  const base = task(project(1).id, "2026-10-20T10:00:00.000Z");

  it("reads what the last touch did from the lifecycle timestamps", () => {
    expect(lastTouch({ ...base, createdAt: base.updatedAt }).kind).toBe("created");
    expect(lastTouch({ ...base, startedAt: base.updatedAt }).kind).toBe("started");
    expect(lastTouch({ ...base, startedAt: "2026-10-19T00:00:00.000Z", completedAt: base.updatedAt }).kind).toBe(
      "completed",
    );
    expect(lastTouch({ ...base, startedAt: "2026-10-19T00:00:00.000Z" }).kind).toBe("updated");
  });

  it("names the actor only when the newest activity entry is that touch", () => {
    const entry = { action: "updated" as const, actor: "claude", timestamp: base.updatedAt };
    expect(lastTouch({ ...base, activity: [entry] }).actor).toBe("claude");
    expect(
      lastTouch({ ...base, activity: [{ ...entry, timestamp: "2026-10-19T00:00:00.000Z" }] }).actor,
    ).toBeUndefined();
    expect(lastTouch(base).actor).toBeUndefined();
  });
});

describe("whereYouLeftOff", () => {
  it("is empty without projects", () => {
    expect(whereYouLeftOff([], [])).toEqual({
      lastProject: undefined,
      inProgress: [],
      inProgressCount: 0,
      recent: [],
    });
  });

  it("picks the project with the newest touch and counts its open work", () => {
    const quiet = project(1, { updatedAt: "2026-10-15T00:00:00.000Z" });
    const busy = project(2);
    const tasks = [
      task(busy.id, "2026-10-21T09:00:00.000Z", { status: "in_progress" }),
      task(busy.id, "2026-10-20T09:00:00.000Z", { status: "todo" }),
      task(busy.id, "2026-10-19T09:00:00.000Z", { status: "done" }),
    ];
    expect(whereYouLeftOff([quiet, busy], tasks).lastProject).toEqual({
      project: busy,
      lastActiveAt: "2026-10-21T09:00:00.000Z",
      inProgressCount: 1,
      openCount: 2,
    });
  });

  it("lists in-progress tasks newest first with their next unchecked subtask", () => {
    const p = project(1);
    const older = task(p.id, "2026-10-20T09:00:00.000Z", { status: "in_progress" });
    const newer = task(p.id, "2026-10-21T09:00:00.000Z", {
      status: "in_progress",
      checklist: [
        { text: "Write schema", done: true },
        { text: "Write migration", done: false },
        { text: "Ship", done: false },
      ],
    });
    const todo = task(p.id, "2026-10-22T09:00:00.000Z");
    const result = whereYouLeftOff([p], [older, todo, newer]);
    expect(result.inProgress).toEqual([
      { task: newer, project: p, nextSubtask: "Write migration" },
      { task: older, project: p, nextSubtask: undefined },
    ]);
    expect(result.inProgressCount).toBe(2);
  });

  it("caps the lists but still counts every in-progress task", () => {
    const p = project(1);
    const tasks = Array.from({ length: LEFT_OFF_RECENT_LIMIT + 2 }, (_, i) =>
      task(p.id, `2026-10-${String(10 + i)}T09:00:00.000Z`, { status: "in_progress" }),
    );
    const result = whereYouLeftOff([p], tasks);
    expect(result.inProgress).toHaveLength(LEFT_OFF_IN_PROGRESS_LIMIT);
    expect(result.inProgressCount).toBe(tasks.length);
    expect(result.recent).toHaveLength(LEFT_OFF_RECENT_LIMIT);
    expect(result.recent[0]?.task).toBe(tasks.at(-1));
  });

  it("describes recent touches, including finished tasks", () => {
    const p = project(1);
    const done = task(p.id, "2026-10-21T12:00:00.000Z", {
      status: "done",
      startedAt: "2026-10-21T09:00:00.000Z",
      completedAt: "2026-10-21T12:00:00.000Z",
      activity: [{ action: "completed", actor: "claude", timestamp: "2026-10-21T12:00:00.000Z" }],
    });
    expect(whereYouLeftOff([p], [done]).recent).toEqual([
      { task: done, project: p, at: done.updatedAt, kind: "completed", actor: "claude" },
    ]);
  });

  it("leaves out archived projects, their tasks and archived tasks", () => {
    const live = project(1);
    const archived = project(2, { archived: true, updatedAt: "2026-10-22T00:00:00.000Z" });
    const hidden = [
      task(archived.id, "2026-10-22T09:00:00.000Z", { status: "in_progress" }),
      task(live.id, "2026-10-22T10:00:00.000Z", { status: "archived" }),
    ];
    const kept = task(live.id, "2026-10-20T09:00:00.000Z", { status: "in_progress" });
    const result = whereYouLeftOff([live, archived], [...hidden, kept]);
    expect(result.lastProject?.project).toBe(live);
    expect(result.inProgress.map((entry) => entry.task)).toEqual([kept]);
    expect(result.recent.map((entry) => entry.task)).toEqual([kept]);
  });

  it("leaves pending-approval backlog tasks out of every summary", () => {
    const quiet = project(1, { updatedAt: "2026-10-15T00:00:00.000Z" });
    const backlogProject = project(2);
    const kept = task(quiet.id, "2026-10-20T09:00:00.000Z", { status: "in_progress" });
    const backlog = task(backlogProject.id, "2026-10-22T09:00:00.000Z", {
      pendingApproval: true,
    });

    const result = whereYouLeftOff([quiet, backlogProject], [kept, backlog]);

    expect(result.lastProject?.project).toBe(quiet);
    expect(result.lastProject?.openCount).toBe(1);
    expect(result.inProgress.map((entry) => entry.task)).toEqual([kept]);
    expect(result.inProgressCount).toBe(1);
    expect(result.recent.map((entry) => entry.task)).toEqual([kept]);
  });
});

describe("whileYouWereAway", () => {
  it("places each newly touched task in one current outcome and groups children under their parent", () => {
    const p = project(1);
    const umbrella = task(p.id, LAST_DISMISSED_AT, { title: "Release", status: "todo" });
    const finished = task(p.id, "2026-10-21T10:00:00.000Z", {
      title: "Ship API",
      status: "done",
      parentId: umbrella.id,
      activity: [
        { action: "updated", actor: "agent", timestamp: "2026-10-21T10:00:00.000Z" },
        { action: "completed", actor: "agent", timestamp: "2026-10-21T11:00:00.000Z" },
      ],
      completedAt: "2026-10-21T11:00:00.000Z",
      updatedAt: "2026-10-21T11:00:00.000Z",
    });
    const failed = task(p.id, "2026-10-21T10:00:00.000Z", { status: "in_progress" });
    const explicitStuck = task(p.id, "2026-10-21T10:01:00.000Z", { status: "todo" });
    const waiting = task(p.id, "2026-10-21T10:02:00.000Z", { status: "todo" });
    const needsHuman = task(p.id, "2026-10-21T10:03:00.000Z", { status: "todo", needsHuman: "Choose a database" });
    const waitingRun = task(p.id, "2026-10-21T10:04:00.000Z", { status: "todo" });
    const working = task(p.id, "2026-10-21T10:05:00.000Z", { status: "in_progress" });
    const activeRun = task(p.id, LAST_DISMISSED_AT, { status: "todo" });
    const unchanged = task(p.id, LAST_DISMISSED_AT, { status: "in_progress" });
    const noOutcome = task(p.id, "2026-10-21T10:06:00.000Z", { status: "todo" });
    const finishedDespiteAttention = task(p.id, "2026-10-21T10:07:00.000Z", { status: "done" });
    const summary = whileYouWereAway({
      projects: [p],
      tasks: [
        umbrella,
        finished,
        failed,
        explicitStuck,
        waiting,
        needsHuman,
        waitingRun,
        working,
        activeRun,
        unchanged,
        noOutcome,
        finishedDespiteAttention,
      ],
      runs: [
        run(failed, "failed", "2026-10-21T10:00:00.000Z"),
        run(waitingRun, "waiting_for_approval", "2026-10-21T10:04:00.000Z"),
        run(activeRun, "working", "2026-10-21T10:08:00.000Z"),
      ],
      lastDismissedAt: LAST_DISMISSED_AT,
      waitingTaskIds: [waiting.id, finishedDespiteAttention.id],
      stuckTaskIds: [explicitStuck.id, finishedDespiteAttention.id],
    });

    expect(summary.finished.flatMap((group) => group.tasks.map((entry) => entry.task.id)).sort()).toEqual(
      [finishedDespiteAttention.id, finished.id].sort(),
    );
    expect(
      summary.finished.find((group) => group.umbrella.id === umbrella.id)?.tasks.map((entry) => entry.task.id),
    ).toEqual([finished.id]);
    expect(summary.stuck.flatMap((group) => group.tasks.map((entry) => entry.task.id))).toEqual([
      failed.id,
      explicitStuck.id,
    ]);
    expect(summary.waiting.flatMap((group) => group.tasks.map((entry) => entry.task.id))).toEqual([
      waiting.id,
      needsHuman.id,
      waitingRun.id,
    ]);
    expect(summary.working.flatMap((group) => group.tasks.map((entry) => entry.task.id))).toEqual([
      working.id,
      activeRun.id,
    ]);
  });

  it("uses task activity and run updates as the change cursor, and ignores invalid project/task rows", () => {
    const live = project(1);
    const archived = project(2, { archived: true });
    const activityTask = task(live.id, LAST_DISMISSED_AT, {
      status: "todo",
      activity: [{ action: "updated", actor: "agent", timestamp: "2026-10-21T10:00:00.000Z" }],
    });
    const runTask = task(live.id, LAST_DISMISSED_AT, { status: "todo" });
    const archivedProjectTask = task(archived.id, "2026-10-21T10:01:00.000Z", { status: "in_progress" });
    const archivedTask = task(live.id, "2026-10-21T10:02:00.000Z", { status: "archived" });
    const approval = task(live.id, "2026-10-21T10:03:00.000Z", { status: "todo", pendingApproval: true });
    const foreignParent = task(live.id, "2026-10-21T10:04:00.000Z", {
      status: "in_progress",
      parentId: task(archived.id, LAST_DISMISSED_AT).id,
    });
    const missingProject = task("missing-project", "2026-10-21T10:05:00.000Z", { status: "in_progress" });

    const summary = whileYouWereAway({
      projects: [live, archived],
      tasks: [activityTask, runTask, archivedProjectTask, archivedTask, approval, foreignParent, missingProject],
      runs: [run(runTask, "working", "2026-10-21T10:06:00.000Z")],
      lastDismissedAt: LAST_DISMISSED_AT,
      waitingTaskIds: [activityTask.id],
    });

    expect(summary.waiting[0]?.tasks[0]?.task).toBe(activityTask);
    expect(summary.working.map((group) => group.tasks[0]?.task)).toEqual([runTask, foreignParent]);
    expect(summary.working.find((group) => group.tasks[0]?.task.id === foreignParent.id)?.umbrella).toBe(foreignParent);
  });
});
