import type { AgentRun, Project, Task, T3ThreadListItem } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { isSettleableOrphan, ORPHAN_STALE_AFTER_MS } from "../../src/t3/service/orphan-settle";
import { findOrphanSiblingTaskId, type OrphanSiblingContext } from "../../src/t3/service/orphan-siblings";

const HOST_ID = "host-a";
const WORKTREE = "/home/dev/.t3/worktrees/bitig/bitig-BIT-391";
const NOW = Date.parse("2026-12-10T12:00:00.000Z");

const project: Project = {
  id: "project-bitig",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const task: Task = {
  id: "task-391",
  projectId: project.id,
  title: "Umbrella",
  description: "",
  status: "in_progress",
  number: 391,
  isPublic: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const trackedRun: AgentRun = {
  id: "run-391",
  taskId: task.id,
  threadId: "thread-umbrella",
  hostId: HOST_ID,
  t3ProjectId: "t3-proj-bitig",
  state: "working",
  worktreePath: WORKTREE,
  branch: "bitig/BIT-391",
  startedAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
};

const context: OrphanSiblingContext = {
  runs: [trackedRun],
  tasksById: new Map([[task.id, task]]),
  projectsById: new Map([[project.id, project]]),
};

function helperThread(overrides: Partial<T3ThreadListItem>): T3ThreadListItem {
  return {
    threadId: "thread-helper",
    title: "BIT-391 continue via Claude",
    status: "running",
    gitMetadata: { worktreePath: WORKTREE, branch: "bitig/BIT-391" },
    ...overrides,
  };
}

describe("orphan sibling classifier (#BIT-439)", () => {
  it("classifies a same-worktree helper that carries the task code as an orphan of the tracked task", () => {
    expect(findOrphanSiblingTaskId(HOST_ID, helperThread({}), context)).toBe(task.id);
  });

  it("matches on branch alone when the helper reports no worktree", () => {
    const thread = helperThread({ gitMetadata: { branch: "bitig/BIT-391" } });
    expect(findOrphanSiblingTaskId(HOST_ID, thread, context)).toBe(task.id);
  });

  it("does not classify a helper from another checkout, even with the task code in its title", () => {
    const thread = helperThread({ gitMetadata: { worktreePath: "/tmp/elsewhere", branch: "feature/other" } });
    expect(findOrphanSiblingTaskId(HOST_ID, thread, context)).toBeUndefined();
  });

  it("does not classify a same-worktree thread whose title lacks the task code", () => {
    expect(findOrphanSiblingTaskId(HOST_ID, helperThread({ title: "Ad-hoc refactor" }), context)).toBeUndefined();
  });

  it("does not classify a thread on another host", () => {
    expect(findOrphanSiblingTaskId("host-b", helperThread({}), context)).toBeUndefined();
  });

  it("does not classify against a tracked run that is no longer active", () => {
    const finishedContext = { ...context, runs: [{ ...trackedRun, state: "finished" as const }] };
    expect(findOrphanSiblingTaskId(HOST_ID, helperThread({}), finishedContext)).toBeUndefined();
  });
});

describe("orphan cron settle decision (#BIT-439)", () => {
  it("settles an idle or completed orphan at once", () => {
    expect(isSettleableOrphan(helperThread({ status: "completed", settled: false }), NOW)).toBe(true);
  });

  it("leaves a recently updated active orphan alone", () => {
    const updatedAt = new Date(NOW - 60_000).toISOString();
    expect(isSettleableOrphan(helperThread({ status: "running", updatedAt }), NOW)).toBe(false);
  });

  it("settles an active orphan that has gone stale", () => {
    const updatedAt = new Date(NOW - ORPHAN_STALE_AFTER_MS - 1).toISOString();
    expect(isSettleableOrphan(helperThread({ status: "running", updatedAt }), NOW)).toBe(true);
  });
});
