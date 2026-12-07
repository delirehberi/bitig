import type { Project, Task, UmbrellaChildrenStatusResponse } from "@bitig/core";

export const TIMESTAMP = "2026-11-12T12:00:00.000Z";

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

export function makeTask(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-${String(number).padStart(12, "0")}`,
    projectId: PROJECT.id,
    title: `Task ${String(number)}`,
    description: "",
    status: "todo",
    number,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

export const UMBRELLA = makeTask(183, {
  title: "Umbrella: Model routing and parallel children",
  status: "in_progress",
  checklist: [
    { text: "#BIT-189 Done & merged child", done: true },
    { text: "#BIT-190 Running child A", done: false },
    { text: "#BIT-191 Running child B", done: false },
    { text: "#BIT-192 Ready child C", done: false },
    { text: "#BIT-193 Blocked child D", done: false },
  ],
});

export const CHILD_189 = makeTask(189, {
  title: "Parallel child batches",
  description: "Plan attached to #BIT-183.",
  status: "done",
});
export const CHILD_190 = makeTask(190, {
  title: "Child worktrees and merges",
  description: "Plan attached to #BIT-183.",
  status: "in_progress",
});
export const CHILD_191 = makeTask(191, {
  title: "Run orchestration: umbrella children panel in the web app",
  description: "Plan attached to #BIT-183.",
  status: "in_progress",
});
export const CHILD_192 = makeTask(192, {
  title: "Component tests and polish",
  description: "Plan attached to #BIT-183.",
  status: "todo",
});
export const CHILD_193 = makeTask(193, {
  title: "End-to-end verification",
  description: "Plan attached to #BIT-183.",
  status: "todo",
  dependsOn: [CHILD_191.id],
});

type UmbrellaChildStatus = UmbrellaChildrenStatusResponse["children"][number];

const PROGRESS: UmbrellaChildrenStatusResponse["progress"] = {
  total: 5,
  running: 2,
  merged: 1,
  done: 1,
  needsHuman: 0,
  blocked: 1,
  pendingApproval: 0,
  inProgress: 2,
};

const READY_BATCH: UmbrellaChildrenStatusResponse["readyBatch"] = [
  {
    taskId: CHILD_192.id,
    code: "BIT-192",
    title: CHILD_192.title,
    levelKey: "cheap",
    levelLabel: "Cheap",
    providerInstanceId: "codex",
    model: "gpt-5.4-mini",
    effort: "low",
    touches: ["apps/web/src/components/tasks/**"],
  },
];

const CHILD_STATUS_189: UmbrellaChildStatus = {
  taskId: CHILD_189.id,
  code: "BIT-189",
  title: CHILD_189.title,
  taskStatus: "done",
  childState: "done",
  runState: "finished",
  isRunning: false,
  levelKey: "standard",
  levelLabel: "Standard",
  providerInstanceId: "claudeAgent",
  model: "claude-opus-4-7",
  effort: "medium",
  branch: "bitig/BIT-189",
  headSha: "1111111111111111111111111111111111111111",
  diffStat: { filesChanged: 4, insertions: 120, deletions: 18 },
  merged: true,
  mergedAt: TIMESTAMP,
  mergedSha: "2222222222222222222222222222222222222222",
  inReadyBatch: false,
};

const CHILD_STATUS_190: UmbrellaChildStatus = {
  taskId: CHILD_190.id,
  code: "BIT-190",
  title: CHILD_190.title,
  taskStatus: "in_progress",
  childState: "running",
  runState: "working",
  isRunning: true,
  threadId: "thread-190",
  link: "https://t3.example.test/threads/thread-190",
  levelKey: "strong",
  levelLabel: "Strong",
  providerInstanceId: "claudeAgent",
  model: "claude-opus-4-7",
  effort: "high",
  branch: "bitig/BIT-190",
  headSha: "3333333333333333333333333333333333333333",
  diffStat: { filesChanged: 2, insertions: 64, deletions: 5 },
  merged: false,
  inReadyBatch: false,
};

const CHILD_STATUS_191: UmbrellaChildStatus = {
  taskId: CHILD_191.id,
  code: "BIT-191",
  title: CHILD_191.title,
  taskStatus: "in_progress",
  childState: "running",
  runState: "working",
  isRunning: true,
  threadId: "thread-191",
  levelKey: "standard",
  levelLabel: "Standard",
  providerInstanceId: "codex",
  model: "gpt-5.4",
  branch: "bitig/BIT-191",
  merged: false,
  inReadyBatch: false,
};

const CHILD_STATUS_192: UmbrellaChildStatus = {
  taskId: CHILD_192.id,
  code: "BIT-192",
  title: CHILD_192.title,
  taskStatus: "todo",
  isRunning: false,
  levelKey: "cheap",
  levelLabel: "Cheap",
  providerInstanceId: "codex",
  model: "gpt-5.4-mini",
  effort: "low",
  touches: ["apps/web/src/components/tasks/**"],
  merged: false,
  inReadyBatch: true,
};

const CHILD_STATUS_193: UmbrellaChildStatus = {
  taskId: CHILD_193.id,
  code: "BIT-193",
  title: CHILD_193.title,
  taskStatus: "todo",
  isRunning: false,
  levelKey: "standard",
  levelLabel: "Standard",
  model: "claude-opus-4-7",
  merged: false,
  waitingReason: {
    reason: "blocked",
    detail: "Task BIT-193 is blocked by unfinished dependencies: BIT-191",
    blockingTaskId: CHILD_191.id,
    blockingTaskCode: "BIT-191",
  },
  inReadyBatch: false,
};

export function makeChildrenStatus(
  overrides: Partial<UmbrellaChildrenStatusResponse> = {},
): UmbrellaChildrenStatusResponse {
  return {
    parentTaskId: UMBRELLA.id,
    progress: PROGRESS,
    maxParallelChildren: 3,
    launchReadiness: { ready: true },
    readyBatch: READY_BATCH,
    children: [CHILD_STATUS_189, CHILD_STATUS_190, CHILD_STATUS_191, CHILD_STATUS_192, CHILD_STATUS_193],
    ...overrides,
  };
}
