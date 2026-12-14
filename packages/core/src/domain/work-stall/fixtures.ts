import type { AgentRun } from "../t3";
import type { Project, Task } from "../types";
import type { WorkQueue, WorkQueueEntry } from "../work-queue";
import type { WorkStallSnapshot } from "./snapshot";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const MINUTE_MS = 60_000;
const PROJECT_ID = "project";
const QUEUE_ID = "queue";

export function minutesAgo(minutes: number): string {
  return new Date(NOW - minutes * MINUTE_MS).toISOString();
}

const PROJECT: Project = {
  id: PROJECT_ID,
  name: "Bitig",
  key: "BIT",
  createdAt: minutesAgo(600),
  updatedAt: minutesAgo(600),
} as Project;

/** Task `BIT-<number>`, whose ID is `task-<number>`. */
export function task(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `task-${String(number)}`,
    projectId: PROJECT_ID,
    number,
    title: `Task ${String(number)}`,
    description: "",
    status: "in_progress",
    isPublic: false,
    createdAt: minutesAgo(600),
    updatedAt: minutesAgo(600),
    ...overrides,
  };
}

export function run(number: number, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: `run-${String(number)}`,
    taskId: `task-${String(number)}`,
    hostId: "host",
    t3ProjectId: "t3-project",
    threadId: `thread-${String(number)}`,
    state: "working",
    startedAt: minutesAgo(300),
    updatedAt: minutesAgo(60),
    ...overrides,
  };
}

export const CLEAN_GIT = { branch: "bitig/BIT-1", headSha: "a".repeat(40), worktreePath: "/tmp/one", dirty: false };

export function entry(number: number, overrides: Partial<WorkQueueEntry> = {}): WorkQueueEntry {
  return {
    id: `entry-${String(number)}`,
    queueId: QUEUE_ID,
    taskId: `task-${String(number)}`,
    position: number,
    lane: PROJECT_ID,
    state: "waiting",
    waitingReason: null,
    resolvedSelection: null,
    umbrellaTaskId: null,
    createdAt: minutesAgo(120),
    updatedAt: minutesAgo(120),
    ...overrides,
  };
}

export function queueOf(entries: readonly WorkQueueEntry[], overrides: Partial<WorkQueue> = {}) {
  const queue: WorkQueue = {
    id: QUEUE_ID,
    orgId: "org",
    createdBy: "person",
    prompt: "BIT-1",
    state: "active",
    createdAt: minutesAgo(120),
    updatedAt: minutesAgo(120),
    ...overrides,
  };
  return { queue, entries };
}

export function snapshot(overrides: Partial<WorkStallSnapshot>): WorkStallSnapshot {
  return {
    now: NOW,
    graceMs: 15 * MINUTE_MS,
    queueIdleMs: 30 * MINUTE_MS,
    tasks: [],
    projects: [PROJECT],
    runs: [],
    runChildren: [],
    queues: [],
    openStalls: [],
    hostedProjectIds: new Set([PROJECT_ID]),
    heldEntryIds: new Set(),
    signedOutQueueIds: new Set(),
    ...overrides,
  };
}
